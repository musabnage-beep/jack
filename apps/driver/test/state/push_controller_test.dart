import 'dart:async';
import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/core/push/push_message.dart';
import 'package:jack_driver/core/push/push_messages.dart';
import 'package:jack_driver/data/notifications_repository.dart';
import 'package:jack_driver/state/push_controller.dart';

const String _order = '33333333-3333-4333-8333-333333333333';

/// A transport whose three arrival paths can be fired by hand.
///
/// The point of `PushMessages` being an interface is that the three cases the
/// brief names - app open, app background, app terminated - are three different
/// events rather than three different platform states, and a test can produce
/// each of them without Firebase, a handset, or a `google-services.json`.
class _FakeMessages implements PushMessages {
  _FakeMessages({
    this.available = true,
    this.initial,
    this.firstToken = 'tok-1',
  });

  final bool available;

  /// The terminated-app tap, waiting to be collected at startup.
  PushMessage? initial;

  String? firstToken;

  final StreamController<PushMessage> foregrounds =
      StreamController<PushMessage>.broadcast();
  final StreamController<PushMessage> taps =
      StreamController<PushMessage>.broadcast();
  final StreamController<String> tokens = StreamController<String>.broadcast();

  int starts = 0;
  int initialReads = 0;
  int tokenDeletions = 0;

  @override
  Future<bool> start() async {
    starts += 1;
    return available;
  }

  @override
  Future<String?> token() async => firstToken;

  @override
  Stream<String> get tokenRefreshes => tokens.stream;

  @override
  Stream<PushMessage> get foreground => foregrounds.stream;

  @override
  Stream<PushMessage> get opened => taps.stream;

  @override
  Future<PushMessage?> initialMessage() async {
    initialReads += 1;
    return initial;
  }

  @override
  Future<void> deleteToken() async {
    tokenDeletions += 1;
  }

  Future<void> close() async {
    await foregrounds.close();
    await taps.close();
    await tokens.close();
  }
}

/// The controller, the transport behind it, and everything it was allowed to do.
class _Harness {
  _Harness(this.transport, int status) {
    push =
        PushController(
            messages: transport,
            notifications: NotificationsRepository(
              ApiClient(
                tokens: TokenStore(),
                httpClient: MockClient((http.Request request) async {
                  requests.add(request);
                  return http.Response.bytes(const <int>[], status);
                }),
              ),
            ),
          )
          ..onRoute = (String route) {
            routes.add(route);
            events.add('route:$route');
          }
          ..onRefresh = () async => events.add('refresh');
  }

  final _FakeMessages transport;
  late final PushController push;

  final List<http.Request> requests = <http.Request>[];

  /// Every route the controller asked for, in order.
  final List<String> routes = <String>[];

  /// Routes and refreshes together, which is the only way to assert that a tap
  /// reads the list before it shows it.
  final List<String> events = <String>[];

  Map<String, Object?> bodyOf(http.Request request) =>
      jsonDecode(request.body) as Map<String, Object?>;
}

PushMessage assignment({String id = 'fcm-1'}) => PushMessage(
  id: id,
  title: 'طلب جديد',
  body: 'طلب JK-2026-0042 • فرع الملز',
  data: const <String, String>{
    'type': 'order_assigned',
    'orderId': _order,
    'orderNumber': 'JK-2026-0042',
    'screen': 'order',
  },
);

PushMessage unassignment({String id = 'fcm-2'}) => PushMessage(
  id: id,
  title: 'تم تحويل الطلب إلى مندوب آخر',
  body: 'طلب JK-2026-0042 • لا تتابع التوصيل',
  data: const <String, String>{
    'type': 'order_unassigned',
    'orderId': _order,
    'screen': 'orders',
  },
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  /// Lets a stream event reach its listener.
  ///
  /// A zero delay rather than a pump: these are plain `test` bodies in the real
  /// zone, and a broadcast stream delivers on the next microtask drain.
  Future<void> settle() => Future<void>.delayed(Duration.zero);

  /// A controller wired to a fake transport and a recording API.
  ///
  /// `routes` and `events` are what the controller is allowed to do with a
  /// push, and they are the whole of it: it never marks an order delivered,
  /// removes a card, or changes any state beyond "there is a banner to show".
  _Harness build({
    bool available = true,
    PushMessage? initial,
    String? firstToken = 'tok-1',
    int status = 204,
  }) {
    final _Harness harness = _Harness(
      _FakeMessages(
        available: available,
        initial: initial,
        firstToken: firstToken,
      ),
      status,
    );

    addTearDown(harness.transport.close);
    addTearDown(harness.push.dispose);

    return harness;
  }

  group('signing in', () {
    test('hands the handset\'s address to the server', () async {
      // Without this the server has nowhere to send an assignment, and a driver
      // waits for a buzz that was never addressed to them.
      final _Harness built = build();
      await built.push.signedIn();

      expect(built.push.available, isTrue);
      expect(built.requests, hasLength(1));
      expect(built.requests.single.method, 'POST');
      expect(built.requests.single.url.path, '/api/v1/notifications/devices');
      expect(built.bodyOf(built.requests.single)['token'], 'tok-1');
    });

    test(
      'names no driver, because which account this is comes from the token',
      () async {
        final _Harness built = build();
        await built.push.signedIn();

        final Map<String, Object?> body = built.bodyOf(built.requests.single);

        expect(body.keys, containsAll(<String>['token', 'platform', 'locale']));
        expect(body, isNot(contains('driverId')));
        expect(body, isNot(contains('courierId')));
      },
    );

    test('is safe to call again on every transition to authenticated', () async {
      // Which is what makes it reasonable to call from the session listener
      // rather than tracking whether it was needed. The transport starts once.
      final _Harness built = build();
      await built.push.signedIn();
      await built.push.signedIn();

      expect(built.transport.starts, 1);
      expect(built.requests, hasLength(2));
    });

    test('says out loud when this build has no push at all', () async {
      // The profile screen reads this. A driver who thinks push is on when it
      // is off waits for a buzz instead of pulling to refresh.
      final _Harness built = build(available: false);
      await built.push.signedIn();

      expect(built.push.available, isFalse);
      expect(built.requests, isEmpty);
      expect(built.transport.initialReads, 0);
    });

    test('registers nothing when the transport produced no token', () async {
      final _Harness built = build(firstToken: null);
      await built.push.signedIn();

      expect(built.requests, isEmpty);
    });

    test(
      'still signs the driver in when the registration is refused',
      () async {
        // Registration is not on the critical path of anything: the driver sees
        // every order by polling and by pulling to refresh.
        final _Harness built = build(status: 500);

        await expectLater(built.push.signedIn(), completes);
        expect(built.push.available, isTrue);
      },
    );

    test(
      're-registers when the transport rotates the token behind the app\'s back',
      () async {
        // A reinstall, a restore from backup, or Google's discretion. A driver
        // whose app did not re-register here stops receiving orders silently.
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.tokens.add('tok-2');
        await settle();

        expect(built.requests, hasLength(2));
        expect(built.bodyOf(built.requests.last)['token'], 'tok-2');
      },
    );

    test('does not re-register the token it already has', () async {
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.tokens.add('tok-1');
      await settle();

      expect(built.requests, hasLength(1));
    });
  });

  group('a message while the driver is looking at the app', () {
    test('is put in front of them, because the OS draws nothing', () async {
      // The asymmetry the banner exists for: the operating system draws a tray
      // notification when the app is backgrounded or terminated and *nothing*
      // when it is in the foreground, so the one case where the driver is
      // definitely holding the phone is the one case they would be told nothing.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(assignment());
      await settle();

      expect(built.push.banner?.orderNumber, 'JK-2026-0042');
      expect(built.events, contains('refresh'));
    });

    test('does not navigate anywhere on its own', () async {
      // A driver halfway through handing over one order does not get yanked to
      // another by a notification arriving. The tap is theirs to make.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(assignment());
      await settle();

      expect(built.routes, isEmpty);
    });

    test('is cleared once something has actually shown it', () async {
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(assignment());
      await settle();
      built.push.bannerShown();

      expect(built.push.banner, isNull);
    });

    test('with no words is a signal to refresh and not news', () async {
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(
        const PushMessage(
          id: 'fcm-9',
          data: <String, String>{'type': 'order_assigned'},
        ),
      );
      await settle();

      expect(built.push.banner, isNull);
      expect(built.events, contains('refresh'));
    });

    test(
      'is never applied: a cancellation causes a read, not a removal',
      () async {
        // A push is a copy of something already true on the server. It can be
        // dropped, duplicated or delivered an hour late, so the only safe
        // response is to go and read the real thing.
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.foregrounds.add(
          PushMessage(
            id: 'fcm-cancel',
            title: 'أُلغي الطلب',
            body: 'طلب JK-2026-0042',
            data: const <String, String>{
              'type': 'order_cancelled',
              'orderId': _order,
              'screen': 'orders',
            },
          ),
        );
        await settle();

        expect(built.events, <String>['refresh']);
      },
    );
  });

  group('a redelivery', () {
    test('is shown once, however many times the transport sends it', () async {
      // FCM guarantees at-least-once delivery. The visible cost of not catching
      // this is two banners for one order; the invisible cost is a driver whose
      // phone buzzes twice per delivery learning to ignore it.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(assignment(id: 'fcm-1'));
      await settle();
      built.push.bannerShown();
      built.transport.foregrounds.add(assignment(id: 'fcm-1'));
      await settle();

      expect(built.push.banner, isNull);
      expect(built.events, <String>['refresh']);
    });

    test(
      'is suppressed when a tray tap arrives as both a tap and a banner',
      () async {
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.foregrounds.add(assignment(id: 'fcm-1'));
        await settle();
        built.transport.taps.add(assignment(id: 'fcm-1'));
        await settle();

        expect(built.routes, isEmpty);
      },
    );

    test(
      'does not suppress a genuinely new message about the same order',
      () async {
        // An acknowledgement and the resolution that follows it are two pieces of
        // news seconds apart, and the driver needs both.
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.foregrounds.add(assignment(id: 'fcm-1'));
        await settle();
        built.push.bannerShown();
        built.transport.foregrounds.add(unassignment(id: 'fcm-2'));
        await settle();

        expect(built.push.banner?.type, 'order_unassigned');
      },
    );

    test(
      'is forgotten after a sign-out, so the next driver sees their own news',
      () async {
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.foregrounds.add(assignment(id: 'fcm-1'));
        await settle();
        await built.push.reset();

        built.transport.foregrounds.add(assignment(id: 'fcm-1'));
        await settle();

        expect(built.push.banner, isNotNull);
      },
    );
  });

  group('a tap on a tray notification', () {
    test('opens the order it names', () async {
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.taps.add(assignment());
      await settle();

      expect(built.routes, <String>['/orders/$_order']);
    });

    test('refreshes before it navigates', () async {
      // A tap on a reassignment lands on الطلبات, and the list the driver reads
      // there should be the one that no longer has their old order in it.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.taps.add(unassignment());
      await settle();

      expect(built.events, <String>['refresh', 'route:/orders']);
    });

    test('lands on the list for an order that is no longer theirs', () async {
      // Not on the order. `GET /driver/orders/:id` answers 404 once the order
      // has moved on, and an error page is the worst possible answer to the one
      // notification that tells a driver to stop riding.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.taps.add(unassignment());
      await settle();

      expect(built.routes, <String>['/orders']);
    });

    test('stays put when the payload names no screen the app knows', () async {
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.taps.add(
        const PushMessage(
          id: 'fcm-odd',
          title: 'x',
          data: <String, String>{'screen': '/profile/support'},
        ),
      );
      await settle();

      expect(built.routes, isEmpty);
      // Still worth a read: something changed, even if the app cannot place it.
      expect(built.events, <String>['refresh']);
    });
  });

  group('a tap that started the process', () {
    test(
      'is collected, because there was no stream to deliver it to',
      () async {
        // The terminated-app case. Nothing was running when the driver pressed
        // the notification, so the tap has to be asked for at startup.
        final _Harness built = build(initial: assignment());
        await built.push.signedIn();

        expect(built.transport.initialReads, 1);
        expect(built.routes, <String>['/orders/$_order']);
      },
    );

    test('is collected exactly once', () async {
      final _Harness built = build(initial: assignment());
      await built.push.signedIn();
      await built.push.signedIn();

      expect(built.transport.initialReads, 1);
      expect(built.routes, hasLength(1));
    });

    test('does not send a second driver to the first driver\'s order', () async {
      // A branch handset that two drivers sign into in turn. Without the latch,
      // signing in would navigate out of the login flow to an order from an
      // hour ago that belongs to somebody else.
      final _Harness built = build(initial: assignment());
      await built.push.signedIn();
      await built.push.reset();
      await built.push.signedIn();

      expect(built.routes, hasLength(1));
    });
  });

  group('the driver pressing عرض on a banner', () {
    test(
      'navigates, even though the banner already recorded the message',
      () async {
        // Recording it is what produced the banner. A deliberate press is not the
        // kind of duplicate the guard exists for.
        final _Harness built = build();
        await built.push.signedIn();

        built.transport.foregrounds.add(assignment());
        await settle();
        built.push.follow(built.push.banner!);

        expect(built.routes, <String>['/orders/$_order']);
      },
    );

    test('does nothing for a message with nowhere to go', () async {
      final _Harness built = build();

      built.push.follow(
        const PushMessage(id: 'fcm-x', title: 'x', data: <String, String>{}),
      );

      expect(built.routes, isEmpty);
    });
  });

  group('signing out', () {
    test(
      'hands the handset\'s address back while the session still exists',
      () async {
        // This is an authenticated route, so it must run before the credential
        // that proves the token was this driver's is cleared.
        final _Harness built = build();
        await built.push.signedIn();
        await built.push.retire();

        expect(built.requests.last.method, 'DELETE');
        expect(built.requests.last.url.path, '/api/v1/notifications/devices');
        expect(built.bodyOf(built.requests.last)['token'], 'tok-1');
      },
    );

    test(
      'does not refuse to sign somebody out when the server is unreachable',
      () async {
        final _Harness built = build(status: 500);
        await built.push.signedIn();

        await expectLater(built.push.retire(), completes);
      },
    );

    test(
      'says nothing to the server when there was no token to retire',
      () async {
        final _Harness built = build(firstToken: null);
        await built.push.signedIn();
        await built.push.retire();

        expect(built.requests, isEmpty);
      },
    );

    test('deletes the token at the transport, not merely locally', () async {
      // Two drivers sharing a branch handset is ordinary, and a token that
      // outlived the first driver's session would deliver their next assignment
      // to the second driver's lock screen.
      final _Harness built = build();
      await built.push.signedIn();

      built.transport.foregrounds.add(assignment());
      await settle();
      await built.push.reset();

      expect(built.transport.tokenDeletions, 1);
      expect(built.push.banner, isNull);
    });
  });
}
