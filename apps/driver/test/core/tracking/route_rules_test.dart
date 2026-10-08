import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/distance.dart';
import 'package:jack_driver/core/tracking/route_rules.dart';
import 'package:jack_driver/models/delivery_route.dart';

/// Riyadh, and a door a few streets away from it.
const Coordinates kDriver = Coordinates(latitude: 24.7136, longitude: 46.6753);
const Coordinates kDoor = Coordinates(latitude: 24.72, longitude: 46.68);

final DateTime kNow = DateTime.utc(2026, 10, 8, 9, 1);

DeliveryRoute routeFrom({
  int durationSeconds = 600,
  int distanceMeters = 4000,
  Duration age = Duration.zero,
  List<Coordinates>? points,
}) => DeliveryRoute(
  distanceMeters: distanceMeters,
  durationSeconds: durationSeconds,
  points: points ?? const <Coordinates>[kDriver, kDoor],
  computedAt: kNow.subtract(age),
  originRecordedAt: kNow.subtract(age),
);

void main() {
  /// The brief's "never use default or random coordinates" is a property of this
  /// function and of nothing else: it is the only gate between a saved column and
  /// a pin on a map.
  group('deciding whether a coordinate is a place', () {
    test('accepts a real address in the country we deliver in', () {
      expect(coordinateProblem(kDoor), isNull);
      expect(isServiceableCoordinate(kDoor), isTrue);
    });

    test(
      'refuses null island, which is an unset column rather than a place',
      () {
        expect(
          coordinateProblem(const Coordinates(latitude: 0, longitude: 0)),
          CoordinateProblem.placeholder,
        );
      },
    );

    test('refuses a coordinate that merely lost precision near the origin', () {
      // A float that kept its sign and dropped its magnitude lands here. It is
      // still "nobody filled this in", and it is still a thousand kilometres from
      // any address worth protecting.
      expect(
        coordinateProblem(const Coordinates(latitude: 0.001, longitude: 0.002)),
        CoordinateProblem.placeholder,
      );
    });

    test('calls a half-zeroed pair out of area, not a placeholder', () {
      // A latitude that survived next to a longitude that did not. It is a real
      // point in the Gulf of Guinea, so "outside the delivery area" is the honest
      // diagnosis and sends someone to look at the address rather than the code.
      expect(
        coordinateProblem(const Coordinates(latitude: 24.7136, longitude: 0)),
        CoordinateProblem.outsideServiceArea,
      );
    });

    test('refuses a real address in another country', () {
      // Cairo. Valid, finite, in range, and not somewhere this business delivers.
      expect(
        coordinateProblem(
          const Coordinates(latitude: 30.0444, longitude: 31.2357),
        ),
        CoordinateProblem.outsideServiceArea,
      );
    });

    test('refuses a latitude outside the range a latitude can take', () {
      expect(
        coordinateProblem(const Coordinates(latitude: 91, longitude: 46.6753)),
        CoordinateProblem.outOfRange,
      );
    });

    test('refuses NaN, which is a bug rather than a location', () {
      expect(
        coordinateProblem(
          Coordinates(latitude: double.nan, longitude: 46.6753),
        ),
        CoordinateProblem.notFinite,
      );
      expect(
        coordinateProblem(
          const Coordinates(latitude: 24.7136, longitude: double.infinity),
        ),
        CoordinateProblem.notFinite,
      );
    });

    test('gives every problem its own sentence', () {
      // Four reasons exist because they lead to four different actions. One shared
      // "موقع غير صالح" would hide which, and the point of the enum would be lost.
      final Set<String> labels = CoordinateProblem.values
          .map((CoordinateProblem problem) => problem.label)
          .toSet();
      expect(labels.every((String label) => label.isNotEmpty), isTrue);
      // notFinite and outOfRange deliberately share one: both are bugs, and a
      // driver can act on neither differently.
      expect(labels, hasLength(3));
    });
  });

  group('counting down an arrival time', () {
    test('subtracts the time that has actually passed', () {
      final int? remaining = remainingSeconds(
        route: routeFrom(
          durationSeconds: 600,
          age: const Duration(seconds: 30),
        ),
        now: kNow,
      );
      expect(remaining, 570);
    });

    test('reads a route priced this instant at its full duration', () {
      expect(remainingSeconds(route: routeFrom(), now: kNow), 600);
    });

    test('floors at zero rather than counting backwards', () {
      // The driver should be at the door. A negative countdown would be a clock
      // bug rendered as a fact.
      final int? remaining = remainingSeconds(
        route: routeFrom(durationSeconds: 20, age: const Duration(seconds: 50)),
        now: kNow,
      );
      expect(remaining, 0);
    });

    test('refuses to count down from a route that has aged out', () {
      // The whole point. A number derived from a two-minute-old route looks live,
      // moves like it is live, and is wrong.
      final int? remaining = remainingSeconds(
        route: routeFrom(age: kRouteFreshFor + const Duration(seconds: 1)),
        now: kNow,
      );
      expect(remaining, isNull);
    });

    test('refuses a route stamped in the future', () {
      // A provider or a device clock that is ahead. Treated as unusable rather
      // than as a longer journey.
      final int? remaining = remainingSeconds(
        route: routeFrom(age: const Duration(seconds: -5)),
        now: kNow,
      );
      expect(remaining, isNull);
    });

    test('says the driver is arriving instead of counting the last minute', () {
      expect(isArriving(90), isTrue);
      expect(isArriving(91), isFalse);
      expect(isArriving(null), isFalse);
    });
  });

  group('the arrival line on the card', () {
    test('carries the distance beside the time', () {
      final EtaView eta = EtaView.of(RouteAvailable(routeFrom()), kNow);
      expect(eta, isA<EtaKnown>());
      final EtaKnown known = eta as EtaKnown;
      expect(known.remainingSeconds, 600);
      expect(known.distanceMeters, 4000);
      expect(known.arriving, isFalse);
    });

    test('passes the provider failure through rather than estimating', () {
      final EtaView eta = EtaView.of(
        const RouteUnavailable(RouteUnavailableReason.providerUnavailable),
        kNow,
      );
      expect(
        (eta as EtaMissing).reason,
        RouteUnavailableReason.providerUnavailable,
      );
    });

    test('turns a route that aged out into a reason, not a stale number', () {
      final EtaView eta = EtaView.of(
        RouteAvailable(routeFrom(age: const Duration(minutes: 2))),
        kNow,
      );
      expect((eta as EtaMissing).reason, RouteUnavailableReason.routeStale);
    });

    test('gives every reason its own non-empty sentence', () {
      // Seven states, seven things for a driver to do about it - or to ignore.
      // A single shared "غير متوفر" would hide which.
      final Set<String> labels = RouteUnavailableReason.values
          .map((RouteUnavailableReason reason) => reason.label)
          .toSet();
      expect(labels, hasLength(RouteUnavailableReason.values.length));
      expect(labels.every((String label) => label.isNotEmpty), isTrue);
    });
  });

  group('reading the wire', () {
    test('parses a priced route', () {
      final RouteOutcome outcome = readRoute(<String, Object?>{
        'route': <String, Object?>{
          'available': true,
          'route': <String, Object?>{
            'distanceMeters': 4200,
            'durationSeconds': 780,
            'points': <Object?>[
              <String, Object?>{'latitude': 24.7136, 'longitude': 46.6753},
              <String, Object?>{'latitude': 24.72, 'longitude': 46.68},
            ],
            'computedAt': '2026-10-08T09:00:30.000Z',
            'originRecordedAt': '2026-10-08T09:00:30.000Z',
          },
        },
      });

      expect(outcome, isA<RouteAvailable>());
      final DeliveryRoute route = (outcome as RouteAvailable).route;
      expect(route.distanceMeters, 4200);
      expect(route.points, hasLength(2));
      expect(remainingSeconds(route: route, now: kNow), 750);
    });

    test('parses each reason the server can send', () {
      for (final RouteUnavailableReason reason in <RouteUnavailableReason>[
        RouteUnavailableReason.noDestination,
        RouteUnavailableReason.noOrigin,
        RouteUnavailableReason.originStale,
        RouteUnavailableReason.providerUnavailable,
        RouteUnavailableReason.noRouteFound,
        RouteUnavailableReason.notConfigured,
      ]) {
        final RouteOutcome outcome = readRoute(<String, Object?>{
          'route': <String, Object?>{'available': false, 'reason': reason.wire},
        });
        expect((outcome as RouteUnavailable).reason, reason);
      }
    });

    test('survives a reason this build has never heard of', () {
      // A newer server naming a failure this app does not know must cost the
      // sentence and nothing else. A driver in a stairwell does not need the order
      // screen to fail over an enum.
      final RouteOutcome outcome = readRoute(<String, Object?>{
        'route': <String, Object?>{
          'available': false,
          'reason': 'toll_road_refused',
        },
      });
      expect(
        (outcome as RouteUnavailable).reason,
        RouteUnavailableReason.unknown,
      );
    });

    test('survives a route field that is missing entirely', () {
      expect(
        (readRoute(<String, Object?>{}) as RouteUnavailable).reason,
        RouteUnavailableReason.unknown,
      );
    });

    test('survives an available route whose body cannot be read', () {
      // A truncated reply that happened to parse as JSON. Better no route than one
      // with `undefined` metres in it, because undefined metres render as a figure.
      final RouteOutcome outcome = readRoute(<String, Object?>{
        'route': <String, Object?>{
          'available': true,
          'route': <String, Object?>{'distanceMeters': 4200},
        },
      });
      expect(
        (outcome as RouteUnavailable).reason,
        RouteUnavailableReason.unknown,
      );
    });
  });

  group('what the map is allowed to draw', () {
    DeliveryMapView viewOf({
      Coordinates destination = kDoor,
      Coordinates? driver = kDriver,
      RouteOutcome? route,
    }) => DeliveryMapView.of(
      destination: destination,
      driver: driver,
      route: route ?? RouteAvailable(routeFrom()),
      now: kNow,
    );

    test('draws both pins and the provider line when all three are good', () {
      final DeliveryMapView view = viewOf();
      expect(view.driver, kDriver);
      expect(view.destination, kDoor);
      expect(view.line, hasLength(2));
      expect(view.destinationProblem, isNull);
      expect(view.framed, hasLength(4));
    });

    test('draws the door alone before the first fix arrives', () {
      // Location denied, switched off, or simply not answered yet. A legitimate
      // state, and the destination is still worth showing.
      final DeliveryMapView view = viewOf(
        driver: null,
        route: const RouteUnavailable(RouteUnavailableReason.noOrigin),
      );
      expect(view.driver, isNull);
      expect(view.destination, kDoor);
      expect(view.framed, <Coordinates>[kDoor]);
    });

    test('drops a driver fix that is not a place in this country', () {
      // The chip has not locked on and the platform handed over zeros. A pin on
      // it would put the driver in the Atlantic on their own screen.
      final DeliveryMapView view = viewOf(
        driver: const Coordinates(latitude: 0, longitude: 0),
      );
      expect(view.driver, isNull);
      expect(view.destination, kDoor);
    });

    test(
      'pins nothing and explains itself when the address has no location',
      () {
        final DeliveryMapView view = viewOf(
          destination: const Coordinates(latitude: 0, longitude: 0),
        );
        expect(view.destinationProblem, CoordinateProblem.placeholder);
        expect(view.destination, isNull);
        expect(view.driver, isNull);
        expect(view.line, isEmpty);
        expect(view.framed, isEmpty);
      },
    );

    test('withholds the arrival time when the destination is unusable', () {
      // Even though the server sent a priced route. A route to a door this app
      // will not draw is not a route the driver can act on, and a number beside a
      // warning invites them to trust the number.
      final DeliveryMapView view = viewOf(
        destination: const Coordinates(latitude: 0, longitude: 0),
        route: RouteAvailable(routeFrom()),
      );
      expect(
        (view.eta as EtaMissing).reason,
        RouteUnavailableReason.noDestination,
      );
    });

    test('draws no line at all when the provider could not answer', () {
      // Not a straight stroke between the two pins. That would look like a
      // measurement, and it would be one this app invented.
      final DeliveryMapView view = viewOf(
        route: const RouteUnavailable(
          RouteUnavailableReason.providerUnavailable,
        ),
      );
      expect(view.line, isEmpty);
      expect(view.framed, <Coordinates>[kDriver, kDoor]);
    });

    test('ignores a one-point line, which is not a line', () {
      final DeliveryMapView view = viewOf(
        route: RouteAvailable(routeFrom(points: const <Coordinates>[kDriver])),
      );
      expect(view.line, isEmpty);
    });

    test('follows the driver as they move', () {
      final Coordinates moved = Coordinates(
        latitude: kDriver.latitude + 0.01,
        longitude: kDriver.longitude,
      );
      expect(viewOf(driver: moved).driver, moved);
      expect(viewOf(driver: moved).driver, isNot(kDriver));
    });
  });

  group('wording a distance', () {
    // ASCII digits here on purpose: NumberFormat('ar') has no locale data under
    // `flutter test` and falls back to them. The unit and the rounding are what
    // these assertions are about.
    test('stays in metres below a kilometre', () {
      expect(formatDistance(420, locale: 'en'), '420 م');
      expect(formatDistance(999, locale: 'en'), '999 م');
    });

    test('switches to kilometres at a kilometre', () {
      expect(formatDistance(1000, locale: 'en'), '1 كم');
      expect(formatDistance(4240, locale: 'en'), '4.2 كم');
    });

    test('keeps one decimal place and no more', () {
      // Ten metres of precision on a figure that changes with the lane taken.
      expect(formatDistance(4238, locale: 'en'), '4.2 كم');
      expect(formatDistance(12_000, locale: 'en'), '12 كم');
    });
  });
}
