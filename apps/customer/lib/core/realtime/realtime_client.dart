import 'dart:async';

import 'package:socket_io_client/socket_io_client.dart' as io;

import '../config/env.dart';

/// The server -> client events this app listens for.
///
/// Mirrors `WS_EVENTS` in `@jack/contracts`. Only the three tracking ones are
/// named here; the rest of the contract exists for the dashboards, and an app
/// that subscribed to events it has no screen for would be paying for traffic it
/// throws away.
abstract final class RealtimeEvents {
  static const String driverLocationUpdated = 'driver.location.updated';
  static const String trackingStarted = 'delivery.tracking.started';
  static const String trackingStopped = 'delivery.tracking.stopped';
}

/// The only two things this client may send. Mirrors `WS_CLIENT_EVENTS`.
abstract final class RealtimeClientEvents {
  static const String watchOrder = 'order.watch';
  static const String unwatchOrder = 'order.unwatch';
}

/// One event off the wire, with its name kept.
class RealtimeEvent {
  const RealtimeEvent(this.name, this.payload);

  final String name;
  final Map<String, Object?> payload;
}

/// The live channel, behind an interface.
///
/// An interface because a test that needed a real socket would need a real
/// server, and the interesting behaviour on this side - what happens when an
/// old fix arrives after a new one, what happens when the window closes - has
/// nothing to do with transport. The controller is written against this and
/// cannot tell a fake from a datacentre.
abstract class RealtimeClient {
  /// Every tracking event for every order this client is watching.
  ///
  /// One stream rather than one per event: the consumer is a state machine that
  /// has to see `stopped` in the same order it saw the fixes before it, and
  /// three streams would let those race.
  Stream<RealtimeEvent> get events;

  /// True while the socket is up. A screen shows this so that "the driver has
  /// not moved" is never confused with "this phone is not listening".
  bool get isConnected;

  /// Raised whenever [isConnected] changes.
  Stream<bool> get connection;

  /// Opens the connection and keeps it open.
  ///
  /// Takes no token: the credential is fetched per attempt, because an access
  /// token is a fifteen-minute thing and a delivery is not. A socket handed one
  /// value at sign-in would reconnect with it an hour later and be refused
  /// forever, which on this screen looks exactly like a driver who stopped
  /// moving.
  Future<void> connect();

  /// Closes it, and forgets what was being watched.
  Future<void> disconnect();

  /// Asks to receive one order's position updates.
  ///
  /// Returns whether the server allowed it. A refusal is an ordinary answer -
  /// the usual cause is a screen left open while the order finished - and the
  /// caller shows the order without a map rather than an error.
  Future<bool> watchOrder(String orderId);

  /// Stops receiving them. Always permitted; you may always stop listening.
  Future<void> unwatchOrder(String orderId);
}

/// The real one, over socket.io.
class SocketIoRealtimeClient implements RealtimeClient {
  SocketIoRealtimeClient({required String? Function() token, String? url})
    : _token = token,
      _url = url ?? _defaultUrl;

  /// Where the current access token comes from, read fresh on every attempt.
  final String? Function() _token;

  /// The gateway's namespace, derived from the REST base so that a build
  /// pointed at staging cannot end up with its map wired to production. The
  /// `/api/v1` suffix is stripped because the socket namespace is not versioned
  /// the way the REST surface is.
  static String get _defaultUrl {
    final Uri api = Uri.parse(Env.apiUrl);
    return api.replace(path: '/realtime', query: null).toString();
  }

  final String _url;

  io.Socket? _socket;

  final StreamController<RealtimeEvent> _events =
      StreamController<RealtimeEvent>.broadcast();
  final StreamController<bool> _connection = StreamController<bool>.broadcast();

  /// What this client believes it should be watching.
  ///
  /// Kept so that a reconnection can ask again. Room membership lives on the
  /// server's side of a connection that just died, so a socket that comes back
  /// is in no rooms at all - and a customer who rode a lift would otherwise
  /// watch a marker that never moves again.
  final Set<String> _watched = <String>{};

  /// Whether the app wants a connection. Separates "the socket dropped" from
  /// "the customer signed out", which are the same event on the wire and
  /// opposite instructions about what to do next.
  bool _wanted = false;

  Timer? _retry;
  int _attempts = 0;

  @override
  Stream<RealtimeEvent> get events => _events.stream;

  @override
  Stream<bool> get connection => _connection.stream;

  @override
  bool get isConnected => _socket?.connected ?? false;

  @override
  Future<void> connect() async {
    _wanted = true;
    await _open();
  }

  Future<void> _open() async {
    _teardown();

    final String? token = _token();
    if (token == null) {
      // Signed out between the decision and the attempt. Nothing to
      // authenticate with, and an unauthenticated socket is not worth opening.
      _scheduleRetry();
      return;
    }

    final io.Socket socket = io.io(
      _url,
      io.OptionBuilder()
          // Straight to websockets. The default polling handshake would open an
          // XHR first, which on a phone means an extra round trip on a
          // connection that is about to be upgraded anyway.
          .setTransports(<String>['websocket'])
          .setAuth(<String, String>{'token': token})
          .disableAutoConnect()
          // Reconnection is done here rather than by the library, which would
          // replay this handshake - and so this token - unchanged.
          .disableReconnection()
          .build(),
    );

    socket.onConnect((_) {
      _attempts = 0;
      _connection.add(true);
      // Re-ask for every room, because the server has no memory of a socket
      // that went away.
      for (final String orderId in _watched) {
        socket.emit(RealtimeClientEvents.watchOrder, <String, String>{
          'orderId': orderId,
        });
      }
    });

    socket.onDisconnect((_) {
      _connection.add(false);
      _scheduleRetry();
    });
    // A refused handshake - an expired token, a server restarting - is retried
    // on the same ladder as a dropped one. The next attempt reads the token
    // again, and by then an ordinary REST call will usually have rotated it.
    socket.onConnectError((_) => _scheduleRetry());

    for (final String name in <String>[
      RealtimeEvents.driverLocationUpdated,
      RealtimeEvents.trackingStarted,
      RealtimeEvents.trackingStopped,
    ]) {
      socket.on(name, (Object? payload) {
        if (payload is Map<String, Object?>) {
          _events.add(RealtimeEvent(name, payload));
        }
      });
    }

    _socket = socket;
    socket.connect();
  }

  /// Backs off to half a minute and stays there.
  ///
  /// A phone in a lift reconnects on the first step; a server that is down gets
  /// one attempt every thirty seconds from each handset rather than a stampede
  /// the moment it comes back up.
  void _scheduleRetry() {
    if (!_wanted || _retry != null) return;

    final Duration wait = Duration(
      seconds: switch (_attempts) {
        0 => 1,
        1 => 2,
        2 => 5,
        3 => 10,
        _ => 30,
      },
    );
    _attempts++;
    _retry = Timer(wait, () {
      _retry = null;
      if (_wanted) unawaited(_open());
    });
  }

  /// Drops the socket without giving up on having one.
  void _teardown() {
    final io.Socket? socket = _socket;
    _socket = null;
    socket?.dispose();
  }

  @override
  Future<void> disconnect() async {
    _wanted = false;
    _retry?.cancel();
    _retry = null;
    _attempts = 0;
    _watched.clear();

    final bool was = isConnected;
    _teardown();
    if (was) _connection.add(false);
  }

  @override
  Future<bool> watchOrder(String orderId) async {
    _watched.add(orderId);

    final io.Socket? socket = _socket;
    if (socket == null || !socket.connected) {
      // Not a refusal. The request is remembered and replayed on connect, which
      // is the same path a reconnection takes.
      return false;
    }

    final Completer<bool> answered = Completer<bool>();
    socket.emitWithAck(
      RealtimeClientEvents.watchOrder,
      <String, String>{'orderId': orderId},
      ack: (Object? response) {
        if (answered.isCompleted) return;
        answered.complete(
          response is Map<String, Object?> && response['ok'] == true,
        );
      },
    );

    // A server that never answers must not leave a screen waiting forever for a
    // map it may not be entitled to anyway.
    return answered.future
        .timeout(const Duration(seconds: 10))
        .catchError((Object _) => false);
  }

  @override
  Future<void> unwatchOrder(String orderId) async {
    _watched.remove(orderId);
    _socket?.emit(RealtimeClientEvents.unwatchOrder, <String, String>{
      'orderId': orderId,
    });
  }

  /// Releases the streams. Called once, when the app's dependencies go down.
  Future<void> close() async {
    await disconnect();
    await _events.close();
    await _connection.close();
  }
}
