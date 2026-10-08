import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/core/tracking/location_queue.dart';
import 'package:jack_driver/core/tracking/location_source.dart';
import 'package:jack_driver/data/tracking_repository.dart';
import 'package:jack_driver/models/delivery_route.dart';
import 'package:jack_driver/models/location_fix.dart';
import 'package:jack_driver/models/order.dart';
import 'package:jack_driver/state/tracking_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/fixtures.dart';
import '../support/tracking_fixtures.dart';

/// A GPS chip that can be told what the platform is doing.
///
/// Every state a real handset can be in is one field here: services switched
/// off, permission refused, refused for good, granted only while the app is
/// open, granted always. The controller cannot tell this from a motorbike, which
/// is the point of [LocationSource] existing at all.
class _Chip implements LocationSource {
  _Chip({this.access = const LocationGranted(inBackground: true)});

  /// What the next [request] answers.
  LocationAccess access;

  /// What [check] answers, when it should differ from [access] - a driver who
  /// switched location services off mid-delivery has a live stream that starts
  /// erroring and a permission state that now says why.
  LocationAccess? onCheck;

  int requests = 0;
  int settingsOpened = 0;

  /// One entry per subscription, recording whether the foreground service was
  /// asked for. Its length is how many times the stream was (re)opened.
  final List<bool> watches = <bool>[];

  StreamController<LocationFix>? _stream;

  @override
  Future<LocationAccess> request() async {
    requests++;
    return access;
  }

  @override
  Future<LocationAccess> check() async => onCheck ?? access;

  @override
  Stream<LocationFix> watch({required bool withBackgroundService}) {
    watches.add(withBackgroundService);
    // A fresh one each time, because a single-subscription stream cannot be
    // listened to twice and `retryPermission` re-opens the window. The previous
    // one is closed rather than abandoned, so a test that re-subscribes does not
    // leave a chip quietly running behind it.
    unawaited(_stream?.close());
    _stream = StreamController<LocationFix>();
    return _stream!.stream;
  }

  @override
  Future<void> openSettings() async {
    settingsOpened++;
  }

  /// Delivers a reading, as the chip would.
  Future<void> emit(LocationFix fix) async {
    _stream!.add(fix);
    await settle();
  }

  /// The platform stopped delivering - location services switched off, most
  /// often, which happens mid-delivery more than anyone would like.
  Future<void> fail() async {
    _stream!.addError(StateError('location service disconnected'));
    await settle();
  }
}

/// A stand-in for `POST /driver/orders/:id/location`.
///
/// It records what was handed over rather than what the app meant to hand over,
/// so a test can tell a trail that was uploaded from one that was merely
/// collected.
class _Ingest implements TrackingRepository {
  final List<List<LocationFix>> batches = <List<LocationFix>>[];
  final List<String> orders = <String>[];

  /// No signal. The request never arrives, which is the normal case on this job.
  bool offline = false;

  /// The server's word on whether the window is still open.
  bool trackingActive = true;

  /// Refuses the next upload with this, once.
  ApiException? refusal;

  List<LocationFix> get uploaded =>
      batches.expand((List<LocationFix> batch) => batch).toList();

  @override
  Future<LocationUploadResult> report(
    String orderId,
    List<LocationFix> fixes,
  ) async {
    if (offline) throw const ApiException.network();

    final ApiException? refused = refusal;
    if (refused != null) {
      refusal = null;
      throw refused;
    }

    orders.add(orderId);
    batches.add(List<LocationFix>.of(fixes));
    return LocationUploadResult(
      accepted: fixes.length,
      discarded: 0,
      trackingActive: trackingActive,
    );
  }

  /// Never called. The controller uploads fixes; it does not read routes - the
  /// order screen does, and it does so through its own repository. Throwing rather
  /// than returning an empty answer is what would make that stop being true
  /// visible, instead of a test quietly passing against a stub.
  @override
  Future<RouteOutcome> routeFor(String orderId) =>
      throw StateError('the tracking controller does not read routes');
}

Order orderInStatus(String status, {String id = 'ord_1'}) =>
    Order.fromJson(orderJson(id: id, status: status));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  /// A controller already tracking an order that is out for delivery.
  Future<(TrackingController, _Chip, _Ingest)> riding({
    LocationAccess access = const LocationGranted(inBackground: true),
    String status = 'out_for_delivery',
  }) async {
    final _Chip chip = _Chip(access: access);
    final _Ingest ingest = _Ingest();
    final TrackingController controller = TrackingController(
      location: chip,
      tracking: ingest,
    );
    await controller.syncWith(orderInStatus(status));
    await settle();
    return (controller, chip, ingest);
  }

  group('the window opens and closes with the order, and never otherwise', () {
    test('nothing is sampled before the order leaves the branch', () async {
      final _Chip chip = _Chip();
      final TrackingController controller = TrackingController(
        location: chip,
        tracking: _Ingest(),
      );

      for (final String status in <String>[
        'ready',
        'courier_assigned',
        'driver_accepted',
        'driver_at_store',
        'picked_up',
      ]) {
        await controller.syncWith(orderInStatus(status));
      }

      // Not one permission prompt and not one subscription: a driver walking
      // around a stockroom is nobody's business.
      expect(chip.requests, 0);
      expect(chip.watches, isEmpty);
      expect(controller.phase, TrackingPhase.off);
      expect(controller.orderId, isNull);
    });

    test('the road opens it', () async {
      final (TrackingController controller, _Chip chip, _) = await riding();

      expect(controller.phase, TrackingPhase.starting);
      expect(controller.orderId, 'ord_1');
      expect(chip.watches, hasLength(1));
    });

    test(
      'arriving keeps it open, because the driver is still outside',
      () async {
        final (TrackingController controller, _, _) = await riding(
          status: 'arrived',
        );

        expect(controller.orderId, 'ord_1');
      },
    );

    for (final String ending in <String>[
      'delivered',
      'cancelled',
      'delivery_failed',
    ]) {
      test('$ending closes it', () async {
        final (TrackingController controller, _Chip chip, _) = await riding();
        await chip.emit(fixture());
        expect(controller.phase, TrackingPhase.live);

        await controller.syncWith(orderInStatus(ending));

        expect(controller.phase, TrackingPhase.off);
        expect(controller.orderId, isNull);
        expect(controller.latest, isNull);
      });
    }

    test('an order taken off the driver closes it', () async {
      // Reassignment does not arrive as a status. The order simply stops being
      // in the driver's list, and the absence is the instruction.
      final (TrackingController controller, _, _) = await riding();

      await controller.syncWith(null);

      expect(controller.phase, TrackingPhase.off);
      expect(controller.orderId, isNull);
    });

    test('a repeated poll does not restart the stream', () async {
      // The order list refreshes every thirty seconds. Re-subscribing on each
      // one would re-ask for permission and lose the queue's place.
      final (TrackingController controller, _Chip chip, _) = await riding();

      await controller.syncWith(orderInStatus('out_for_delivery'));
      await controller.syncWith(orderInStatus('arrived'));

      expect(chip.requests, 1);
      expect(chip.watches, hasLength(1));
    });

    test('the next delivery is a new window, not a continuation', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      await chip.emit(fixture());

      await controller.syncWith(orderInStatus('out_for_delivery', id: 'ord_2'));
      await settle();
      await chip.emit(fixture(atSecond: 120, metresNorth: 400));

      expect(chip.watches, hasLength(2));
      expect(controller.orderId, 'ord_2');
      expect(ingest.orders, <String>['ord_1', 'ord_2']);
    });
  });

  group('the app never claims a tracking it does not have', () {
    test('a refused permission reads as blocked, not as live', () async {
      final (TrackingController controller, _, _Ingest ingest) = await riding(
        access: const LocationBlocked(LocationBlock.denied),
      );

      expect(controller.phase, TrackingPhase.blocked);
      expect(controller.block, LocationBlock.denied);
      expect(ingest.uploaded, isEmpty);
    });

    test('so does location services being switched off', () async {
      final (TrackingController controller, _, _) = await riding(
        access: const LocationBlocked(LocationBlock.serviceDisabled),
      );

      expect(controller.phase, TrackingPhase.blocked);
      expect(controller.block, LocationBlock.serviceDisabled);
    });

    test(
      'a permanent refusal offers the settings page, the only way out',
      () async {
        final (TrackingController controller, _Chip chip, _) = await riding(
          access: const LocationBlocked(LocationBlock.deniedForever),
        );

        expect(controller.block, LocationBlock.deniedForever);

        await controller.openSettings();

        expect(chip.settingsOpened, 1);
      },
    );

    test('a blocked start subscribes to nothing at all', () async {
      final (_, _Chip chip, _) = await riding(
        access: const LocationBlocked(LocationBlock.denied),
      );

      expect(chip.watches, isEmpty);
    });

    test(
      'the platform going quiet mid-delivery is a block, not a pause',
      () async {
        final (TrackingController controller, _Chip chip, _) = await riding();
        await chip.emit(fixture());
        expect(controller.phase, TrackingPhase.live);

        chip.onCheck = const LocationBlocked(LocationBlock.serviceDisabled);
        await chip.fail();

        // Still claiming the customer can see them would be a lie the driver has
        // no way to detect and the customer will act on.
        expect(controller.phase, TrackingPhase.blocked);
        expect(controller.block, LocationBlock.serviceDisabled);
      },
    );

    test(
      'a driver who relents is tracked without restarting the app',
      () async {
        final (TrackingController controller, _Chip chip, _) = await riding(
          access: const LocationBlocked(LocationBlock.denied),
        );

        chip.access = const LocationGranted(inBackground: true);
        await controller.retryPermission();
        await chip.emit(fixture());

        expect(chip.requests, 2);
        expect(controller.phase, TrackingPhase.live);
        expect(controller.block, isNull);
      },
    );

    test('retrying with no order in hand asks for nothing', () async {
      final _Chip chip = _Chip();
      final TrackingController controller = TrackingController(
        location: chip,
        tracking: _Ingest(),
      );

      await controller.retryPermission();

      expect(chip.requests, 0);
    });
  });

  group('background access is a warning, not a failure', () {
    test('"all the time" runs the foreground service', () async {
      // Without the `location`-typed service Android throttles a backgrounded
      // process to a handful of fixes an hour, which is a map that stops moving
      // the moment the driver opens their navigation app.
      final (TrackingController controller, _Chip chip, _) = await riding();

      expect(chip.watches.single, isTrue);
      expect(controller.isForegroundOnly, isFalse);
    });

    test('"while using the app" still tracks, and says what it costs', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding(access: const LocationGranted(inBackground: false));
      await chip.emit(fixture());

      // Tracking genuinely works here, right up until the driver locks their
      // phone - which they are about to do. A block would be a lie in the other
      // direction.
      expect(controller.phase, TrackingPhase.live);
      expect(controller.isForegroundOnly, isTrue);
      expect(chip.watches.single, isFalse);
      expect(ingest.uploaded, hasLength(1));
    });
  });

  group('what gets sent, and when', () {
    test('the first fix of a delivery goes immediately', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();

      await chip.emit(fixture(accuracy: 8, speed: 6.5, heading: 91));

      expect(controller.phase, TrackingPhase.live);
      expect(ingest.uploaded, hasLength(1));
      expect(ingest.orders.single, 'ord_1');
      expect(ingest.uploaded.single.accuracy, 8);
      expect(ingest.uploaded.single.speed, 6.5);
      expect(ingest.uploaded.single.heading, 91);
    });

    test('a few metres of drift is shown but not sent', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      await chip.emit(fixture());

      await chip.emit(fixture(atSecond: 15, metresNorth: 4));

      expect(ingest.uploaded, hasLength(1));
      // The screen still shows the driver the newest reading; it is the radio
      // that is being saved, not the truth.
      expect(controller.latest!.recordedAt.second, 15);
    });

    test('a block down the road is sent', () async {
      final (_, _Chip chip, _Ingest ingest) = await riding();
      await chip.emit(fixture());

      await chip.emit(fixture(atSecond: 15, metresNorth: 70));

      expect(ingest.uploaded, hasLength(2));
    });

    test('a driver waiting at a gate still reports on the heartbeat', () async {
      final (_, _Chip chip, _Ingest ingest) = await riding();
      await chip.emit(fixture());

      await chip.emit(fixture(atSecond: 30));
      await chip.emit(fixture(atSecond: 60));

      // "Not moving" and "not reporting" must never look the same to a
      // dispatcher.
      expect(ingest.uploaded, hasLength(2));
      expect(ingest.uploaded.last.recordedAt.second, 0);
      expect(ingest.uploaded.last.recordedAt.minute, 31);
    });

    test(
      'the distance rule is measured from the last fix kept, not the last sent',
      () async {
        // Emptying the queue on a successful upload must not make the next fix
        // look like the first of the delivery - that would turn a fifty-metre rule
        // into no rule at all.
        final (_, _Chip chip, _Ingest ingest) = await riding();

        await chip.emit(fixture());
        await chip.emit(fixture(atSecond: 15, metresNorth: 10));
        await chip.emit(fixture(atSecond: 30, metresNorth: 20));
        await chip.emit(fixture(atSecond: 45, metresNorth: 30));

        expect(ingest.uploaded, hasLength(1));
      },
    );

    test('a position is never invented, only forwarded', () async {
      // Every value the server receives came off the chip with the chip's own
      // timestamp. Nothing interpolates, nothing restamps.
      final (_, _Chip chip, _Ingest ingest) = await riding();
      final LocationFix taken = fixture(atSecond: 7, metresNorth: 12);

      await chip.emit(taken);

      expect(ingest.uploaded.single.latitude, taken.latitude);
      expect(ingest.uploaded.single.longitude, taken.longitude);
      expect(ingest.uploaded.single.recordedAt, taken.recordedAt);
    });
  });

  group('losing the network is not losing the trail', () {
    test('a dead spot queues rather than drops', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.offline = true;

      await chip.emit(fixture(atSecond: 0));
      await chip.emit(fixture(atSecond: 60));
      await chip.emit(fixture(atSecond: 120));

      expect(ingest.uploaded, isEmpty);
      expect(controller.pending, 3);
      // The phone is still producing real positions. No signal is not no GPS.
      expect(controller.phase, TrackingPhase.live);
    });

    test(
      'reconnecting hands the backlog over with its original instants',
      () async {
        final (TrackingController controller, _Chip chip, _Ingest ingest) =
            await riding();
        ingest.offline = true;
        await chip.emit(fixture(atSecond: 0));
        await chip.emit(fixture(atSecond: 60));

        ingest.offline = false;
        await chip.emit(fixture(atSecond: 120));

        expect(controller.pending, 0);
        expect(
          ingest.uploaded.map((LocationFix f) => f.recordedAt).toList(),
          <DateTime>[
            trackingAnchor,
            trackingAnchor.add(const Duration(seconds: 60)),
            trackingAnchor.add(const Duration(seconds: 120)),
          ],
        );
      },
    );

    test(
      'an app killed mid-delivery still owes the trail it collected',
      () async {
        final (TrackingController first, _Chip chip, _Ingest offline) =
            await riding();
        offline.offline = true;
        await chip.emit(fixture(atSecond: 0));
        await chip.emit(fixture(atSecond: 60));
        expect(first.pending, 2);

        // Android reclaimed the process. Nothing was disposed, nothing was
        // flushed, and the driver taps the icon again.
        final _Chip relaunched = _Chip();
        final _Ingest ingest = _Ingest();
        final TrackingController second = TrackingController(
          location: relaunched,
          tracking: ingest,
        );
        await second.syncWith(orderInStatus('out_for_delivery'));
        await settle();

        expect(
          ingest.uploaded.map((LocationFix f) => f.recordedAt).toList(),
          <DateTime>[
            trackingAnchor,
            trackingAnchor.add(const Duration(seconds: 60)),
          ],
        );
        expect(second.pending, 0);
      },
    );

    test(
      'a resumed trail keeps applying the distance rule, not restarting it',
      () async {
        final (TrackingController first, _Chip chip, _Ingest offline) =
            await riding();
        offline.offline = true;
        await chip.emit(fixture(atSecond: 0, metresNorth: 100));

        final _Chip relaunched = _Chip();
        final _Ingest ingest = _Ingest();
        final TrackingController second = TrackingController(
          location: relaunched,
          tracking: ingest,
        );
        await second.syncWith(orderInStatus('out_for_delivery'));
        await settle();
        ingest.offline = true;
        await relaunched.emit(fixture(atSecond: 15, metresNorth: 105));

        // Five metres from where the restored queue left off, inside the
        // heartbeat: the relaunch is not an excuse to report again.
        expect(second.pending, 0);
        expect(first.pending, 1);
      },
    );

    test(
      'a backlog is handed over in batches the server can refuse whole',
      () async {
        final (TrackingController controller, _Chip chip, _Ingest ingest) =
            await riding();
        ingest.offline = true;
        for (int minute = 0; minute < 150; minute++) {
          await chip.emit(fixture(atSecond: minute * 60));
        }
        expect(controller.pending, 150);

        ingest.offline = false;
        await controller.syncWith(orderInStatus('arrived'));
        await settle();
        // The heartbeat timer would get here on its own; the test does not wait a
        // minute for it, so a fix nudges the same flush.
        await chip.emit(fixture(atSecond: 150 * 60));
        await settle();

        expect(
          ingest.batches.map((List<LocationFix> b) => b.length).toList(),
          <int>[100, 51],
        );
        expect(controller.pending, 0);
      },
    );

    test(
      'a queue that overruns its bound drops its oldest, and keeps sampling',
      () async {
        // The bound is injected rather than the real six hundred: what is being
        // checked here is that overflowing it is an ordinary Tuesday for the
        // controller, not that `_trim` counts - the queue's own tests do that.
        final _Chip chip = _Chip();
        final _Ingest ingest = _Ingest()..offline = true;
        final TrackingController controller = TrackingController(
          location: chip,
          tracking: ingest,
          queue: LocationQueue(maximum: 5),
        );
        await controller.syncWith(orderInStatus('out_for_delivery'));
        await settle();

        for (int minute = 0; minute < 8; minute++) {
          await chip.emit(fixture(atSecond: minute * 60));
        }

        expect(controller.pending, 5);
        // Overflow is not a reason to stop sampling, and it is certainly not a
        // reason to tell the driver their phone has gone dark.
        expect(controller.phase, TrackingPhase.live);
        expect(
          controller.latest!.recordedAt,
          trackingAnchor.add(const Duration(minutes: 7)),
        );

        ingest.offline = false;
        await chip.emit(fixture(atSecond: 8 * 60));

        // The five it kept are the five newest, which are the ones a waiting
        // customer needs.
        expect(
          ingest.uploaded.first.recordedAt,
          trackingAnchor.add(const Duration(minutes: 4)),
        );
      },
    );

    test('a refusal that is not the network is left queued too', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.refusal = const ApiException(
        statusCode: 500,
        code: ErrorCodes.internalError,
        message: 'حدث خطأ غير متوقع.',
      );

      await chip.emit(fixture(atSecond: 0));
      expect(controller.pending, 1);

      await chip.emit(fixture(atSecond: 60));

      expect(controller.pending, 0);
      expect(ingest.uploaded, hasLength(2));
    });

    test('an expired session stops hammering the endpoint', () async {
      // The API client is already rotating or has already given up. Retrying on
      // a timer would only spend the refresh token faster.
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.refusal = const ApiException(
        statusCode: 401,
        code: ErrorCodes.tokenExpired,
        message: 'انتهت صلاحية الجلسة.',
      );

      await chip.emit(fixture());

      expect(controller.pending, 1);
      expect(ingest.uploaded, isEmpty);
    });
  });

  group('the server has the last word on the window', () {
    test(
      'a delivery confirmed elsewhere stops the GPS without a poll',
      () async {
        // Delivered from the branch, or cancelled while the driver was riding.
        // Waiting for the next order poll to agree would be thirty more seconds
        // of a customer watching someone who is no longer coming.
        final (TrackingController controller, _Chip chip, _Ingest ingest) =
            await riding();
        ingest.trackingActive = false;

        await chip.emit(fixture());
        await settle();

        expect(controller.phase, TrackingPhase.off);
        expect(controller.orderId, isNull);
      },
    );

    test('a reply the app cannot read does not switch tracking off', () async {
      // The window closes on the server's explicit word, never on a parse
      // failure.
      final LocationUploadResult unreadable = LocationUploadResult.fromJson(
        <String, Object?>{'ok': true},
      );

      expect(unreadable.trackingActive, isTrue);
      expect(unreadable.accepted, 0);
    });

    test(
      'fewer accepted than sent is the stale guard working, not a failure',
      () async {
        // The whole batch is committed, not `accepted`: a fix the server discarded
        // as older than what it holds has been answered, and keeping it would mean
        // re-sending it forever.
        final (TrackingController controller, _Chip chip, _) = await riding();

        await chip.emit(fixture(atSecond: 120));
        await chip.emit(fixture(atSecond: 0, metresNorth: 400));

        expect(controller.pending, 0);
      },
    );
  });

  group('signing out', () {
    test('ends the sampling', () async {
      final (TrackingController controller, _Chip chip, _) = await riding();
      await chip.emit(fixture());

      await controller.reset();

      expect(controller.phase, TrackingPhase.off);
      expect(controller.orderId, isNull);
    });

    test('keeps a trail the customer is still owed', () async {
      // A token expiry is not a resignation. The fixes collected in the last
      // dead spot are still valid when the driver signs back in.
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.offline = true;
      await chip.emit(fixture(atSecond: 0));

      await controller.reset();

      final _Chip after = _Chip();
      final _Ingest resumed = _Ingest();
      final TrackingController back = TrackingController(
        location: after,
        tracking: resumed,
      );
      await back.syncWith(orderInStatus('out_for_delivery'));
      await settle();

      expect(resumed.uploaded.single.recordedAt, trackingAnchor);
    });

    test('a delivered order leaves nothing on the handset', () async {
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.offline = true;
      await chip.emit(fixture(atSecond: 0));

      await controller.syncWith(orderInStatus('delivered'));

      final SharedPreferences store = await SharedPreferences.getInstance();
      expect(store.getString('tracking.queue.ord_1'), isNull);
    });

    test('a last flush is attempted before the trail is dropped', () async {
      // A delivery that ended in a basement car park still has the last two
      // minutes of its route sitting on the handset.
      final (TrackingController controller, _Chip chip, _Ingest ingest) =
          await riding();
      ingest.offline = true;
      await chip.emit(fixture(atSecond: 0));
      await chip.emit(fixture(atSecond: 60));

      ingest.offline = false;
      await controller.syncWith(orderInStatus('delivered'));

      expect(ingest.uploaded, hasLength(2));
      expect(controller.phase, TrackingPhase.off);
    });
  });
}
