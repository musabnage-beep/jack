import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/push/push_message.dart';
import '../core/push/push_messages.dart';
import '../data/notifications_repository.dart';

/// How many message identities to remember when deciding what is a duplicate.
///
/// Bounded because this runs for the length of a shift and an unbounded set of
/// every message id a handset has ever seen is a leak that grows with how hard
/// somebody is working. Thirty-two is far more than the number of pushes that
/// can arrive between one being shown and the next, and a redelivery that
/// arrives after thirty-two newer messages is not a duplicate anybody would
/// recognise as one.
const int _kRemembered = 32;

/// Push, from the app's side.
///
/// Three jobs, and they are here together because they are the same lifecycle:
/// tell the server where this handset is while somebody is signed in, surface a
/// message that arrives while they are looking at the app, and turn a tap into
/// a destination.
///
/// What this class deliberately does *not* do is act on a notification. It never
/// marks an order delivered, never removes a card, never changes any local
/// state beyond "there is a banner to show". A push is a copy of something
/// already true on the server, it can be dropped, duplicated or delivered an
/// hour late, and the one safe response to one is to go and read the real thing
/// - which is why the only side effect here is [onRefresh].
class PushController extends ChangeNotifier {
  PushController({
    required PushMessages messages,
    required NotificationsRepository notifications,
  }) : _messages = messages,
       _notifications = notifications;

  final PushMessages _messages;
  final NotificationsRepository _notifications;

  /// Where to send the driver when they tap a notification.
  ///
  /// A callback rather than a router reference, because the router is built from
  /// the session controller and this object is built beside it; closing over a
  /// not-yet-constructed router would be a cycle dressed up as a lambda. Same
  /// reasoning as `ApiClient.onSessionLost`.
  void Function(String route)? onRoute;

  /// Called when a message says something about the driver's work has changed.
  ///
  /// Wired to the active-orders read. The payload is not applied - a
  /// cancellation does not remove the card, it causes the app to ask the server
  /// what the list is now - so a forged or stale push can cost a refresh and
  /// nothing else.
  Future<void> Function()? onRefresh;

  bool _available = false;

  /// False when this build has no Firebase project, or the driver refused
  /// permission. The profile screen says so out loud: a driver who thinks push
  /// is on when it is off waits for a buzz instead of pulling to refresh.
  bool get available => _available;

  PushMessage? _banner;

  /// The most recent foreground message, waiting to be shown.
  ///
  /// Only ever set while the app is in the foreground, because that is the one
  /// case where the operating system draws nothing and the app must. Cleared by
  /// [bannerShown] once something has actually put it on screen.
  PushMessage? get banner => _banner;

  /// Message identities already acted on, newest last.
  final Queue<String> _seen = Queue<String>();

  String? _token;
  bool _listening = false;
  bool _consumedInitialMessage = false;

  StreamSubscription<PushMessage>? _foreground;
  StreamSubscription<PushMessage>? _opened;
  StreamSubscription<String>? _refreshes;

  /// Starts push for a driver who has just signed in, or who was already.
  ///
  /// Safe to call on every transition to authenticated: the transport starts
  /// once, the streams are subscribed once, and the registration is an upsert on
  /// the server. Re-registering an unchanged token is a round trip and nothing
  /// else, which is a cheaper thing to spend than the correctness of guessing it
  /// was not needed.
  Future<void> signedIn() async {
    if (!_listening) {
      _available = await _messages.start();
      notifyListeners();
      if (!_available) return;

      _foreground = _messages.foreground.listen(_onForeground);
      _opened = _messages.opened.listen(_onOpened);
      _refreshes = _messages.tokenRefreshes.listen(_onTokenRefresh);
      _listening = true;
    }

    await _register(await _messages.token());

    // The terminated-app tap. There was no stream to deliver it to when the
    // driver pressed it, so it has to be collected once - and only once, or a
    // sign-out and sign-in on the same handset would navigate out of the login
    // flow to an order from an hour ago.
    if (!_consumedInitialMessage) {
      _consumedInitialMessage = true;
      final PushMessage? initial = await _messages.initialMessage();
      if (initial != null) _onOpened(initial);
    }
  }

  /// Hands the handset's address back before the session ends.
  ///
  /// Must be awaited *before* `SessionController.signOut`, because this is an
  /// authenticated route and the credential that proves this token was this
  /// driver's is gone the moment the session is cleared. [reset] is the backstop
  /// for the sign-outs that do not come through a button.
  Future<void> retire() async {
    final String? token = _token;
    if (token == null) return;

    try {
      await _notifications.unregister(token: token);
    } on ApiException catch (error) {
      // A row that could not be deleted is a row the server prunes the first
      // time a send to this token comes back `UNREGISTERED`, which the
      // `deleteToken` below guarantees will be the very next one. Nothing here
      // is worth refusing to sign somebody out over.
      debugPrint('device unregister failed: ${error.message}');
    }
  }

  /// Everything push knows about the departing driver, forgotten.
  ///
  /// The token is deleted at the transport and not merely dropped locally. Two
  /// drivers sharing a branch handset is ordinary, and a token that outlived the
  /// first driver's session would deliver their next assignment to the second
  /// driver's lock screen. Deleting it also makes the server's own pruning fire
  /// on the next send, which is what cleans up a [retire] that could not reach
  /// the network.
  Future<void> reset() async {
    _token = null;
    _banner = null;
    _seen.clear();
    notifyListeners();
    await _messages.deleteToken();
  }

  void bannerShown() {
    if (_banner == null) return;
    _banner = null;
    notifyListeners();
  }

  /// The driver pressed عرض on an in-app banner.
  ///
  /// Separate from the tap handler rather than routed through it, because the
  /// duplicate guard has already recorded this message - recording it is what
  /// produced the banner - and a deliberate press by the driver is not the kind
  /// of duplicate that guard exists for.
  void follow(PushMessage message) {
    final String? route = message.route;
    if (route != null) onRoute?.call(route);
  }

  /* ------------------------------- plumbing ------------------------------- */

  Future<void> _register(String? token) async {
    if (token == null || token.isEmpty) return;
    _token = token;

    try {
      await _notifications.register(token: token);
    } on ApiException catch (error) {
      // Registration is not on the critical path of anything. A driver whose
      // token did not land still sees every order by polling and by pulling to
      // refresh; the next sign-in or token rotation tries again.
      debugPrint('device registration failed: ${error.message}');
    }
  }

  void _onTokenRefresh(String token) {
    if (token == _token) return;
    unawaited(_register(token));
  }

  void _onForeground(PushMessage message) {
    if (!_remember(message)) return;
    if (message.hasText) {
      _banner = message;
      notifyListeners();
    }
    unawaited(onRefresh?.call());
  }

  void _onOpened(PushMessage message) {
    if (!_remember(message)) return;

    // The refresh is fired before navigating, not after. A tap on a
    // reassignment lands on الطلبات, and the list the driver reads there should
    // be the one that no longer has their old order in it.
    unawaited(onRefresh?.call());

    final String? route = message.route;
    if (route != null) onRoute?.call(route);
  }

  /// True when this message has not been handled yet.
  ///
  /// The same message reaches here twice for ordinary reasons - FCM's
  /// at-least-once delivery, and a tray tap that the platform reports as both
  /// the initial message and an open event - and the visible cost of not
  /// catching it is two banners for one order. The invisible cost is worse: a
  /// driver whose phone buzzes twice per delivery learns to ignore it, and then
  /// the one notification that mattered is the one they ignored.
  bool _remember(PushMessage message) {
    final String key = message.dedupeKey;
    if (_seen.contains(key)) return false;

    _seen.addLast(key);
    while (_seen.length > _kRemembered) {
      _seen.removeFirst();
    }
    return true;
  }

  @override
  void dispose() {
    unawaited(_foreground?.cancel());
    unawaited(_opened?.cancel());
    unawaited(_refreshes?.cancel());
    super.dispose();
  }
}
