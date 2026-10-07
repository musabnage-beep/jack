import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/models/enums.dart';

void main() {
  group('parsing', () {
    test('every wire value round-trips', () {
      for (final OrderStatus status in OrderStatus.values) {
        expect(OrderStatus.parse(status.wire), status);
      }
      for (final PaymentStatus status in PaymentStatus.values) {
        expect(PaymentStatus.parse(status.wire), status);
      }
      for (final PaymentMethod method in PaymentMethod.values) {
        expect(PaymentMethod.parse(method.wire), method);
      }
      for (final DriverAvailability state in DriverAvailability.values) {
        expect(DriverAvailability.parse(state.wire), state);
      }
      for (final VehicleType type in VehicleType.values) {
        expect(VehicleType.parse(type.wire), type);
      }
    });

    test('an unknown value falls back rather than throwing', () {
      // A server that ships a status this build has never heard of must not put
      // a driver's phone into a red screen halfway through a delivery.
      expect(OrderStatus.parse('teleported'), OrderStatus.pending);
      expect(PaymentMethod.parse('barter'), PaymentMethod.card);
      expect(DriverAvailability.parse('asleep'), DriverAvailability.offline);
      expect(VehicleType.parse('camel'), VehicleType.other);
    });
  });

  group('OrderStatus', () {
    test('isDriverCarrying is exactly the six in the driver leg', () {
      // Mirrors `DRIVER_HELD_STATUSES` in `@jack/contracts`. An order only
      // offered is in the list too: it is not in the driver's hands, but it is
      // theirs to answer and nobody else's to move until they do.
      expect(
        OrderStatus.values.where((OrderStatus s) => s.isDriverCarrying),
        <OrderStatus>[
          OrderStatus.courierAssigned,
          OrderStatus.driverAccepted,
          OrderStatus.driverAtStore,
          OrderStatus.pickedUp,
          OrderStatus.outForDelivery,
          OrderStatus.arrived,
        ],
      );
    });

    test('exactly one status is a question rather than a report', () {
      expect(
        OrderStatus.values.where((OrderStatus s) => s.awaitsAnswer),
        <OrderStatus>[OrderStatus.courierAssigned],
      );
    });

    test('accepting is not carrying - the order is still on the shelf', () {
      // The distinction the whole accept step exists for. A driver who has said
      // yes has not yet been handed anything.
      expect(OrderStatus.driverAccepted.awaitsAnswer, isFalse);
      expect(OrderStatus.driverAccepted.isDriverCarrying, isTrue);
    });

    test('a failed delivery is not terminal - the branch may retry it', () {
      expect(OrderStatus.deliveryFailed.isTerminal, isFalse);
      expect(OrderStatus.delivered.isTerminal, isTrue);
      expect(OrderStatus.cancelled.isTerminal, isTrue);
    });
  });

  group('DriverAvailability', () {
    test('only online can be handed a new order', () {
      expect(DriverAvailability.online.canReceiveAssignment, isTrue);
      expect(DriverAvailability.busy.canReceiveAssignment, isFalse);
      expect(DriverAvailability.offline.canReceiveAssignment, isFalse);
    });

    test('busy is on shift - a driver carrying an order has not gone home', () {
      expect(DriverAvailability.busy.isOnShift, isTrue);
      expect(DriverAvailability.online.isOnShift, isTrue);
      expect(DriverAvailability.offline.isOnShift, isFalse);
    });
  });

  group('DriverOrderAction', () {
    test('mirrors the server transition table for the driver rows', () {
      const Map<DriverOrderAction, List<OrderStatus>> allowed =
          <DriverOrderAction, List<OrderStatus>>{
            DriverOrderAction.acceptAssignment: <OrderStatus>[
              OrderStatus.courierAssigned,
            ],
            DriverOrderAction.declineAssignment: <OrderStatus>[
              OrderStatus.courierAssigned,
            ],
            // Driver-only on the server too: a counter asserting where a rider
            // is standing would be recording the store's guess as the driver's
            // word.
            DriverOrderAction.markAtStore: <OrderStatus>[
              OrderStatus.driverAccepted,
            ],
            // Narrower than the server's rule on purpose: staff may pick up
            // straight from `courier_assigned` when dispatching an external
            // rider, or from `driver_accepted` for a driver whose phone will
            // not send the arrival - but a driver with the app reports reaching
            // the counter first.
            DriverOrderAction.markPickedUp: <OrderStatus>[
              OrderStatus.driverAtStore,
            ],
            DriverOrderAction.markOutForDelivery: <OrderStatus>[
              OrderStatus.pickedUp,
            ],
            DriverOrderAction.markArrived: <OrderStatus>[
              OrderStatus.outForDelivery,
            ],
            DriverOrderAction.markDelivered: <OrderStatus>[
              OrderStatus.outForDelivery,
              OrderStatus.arrived,
            ],
            DriverOrderAction.markDeliveryFailed: <OrderStatus>[
              OrderStatus.courierAssigned,
              OrderStatus.driverAccepted,
              OrderStatus.driverAtStore,
              OrderStatus.pickedUp,
              OrderStatus.outForDelivery,
              OrderStatus.arrived,
            ],
          };

      for (final DriverOrderAction action in DriverOrderAction.values) {
        for (final OrderStatus status in OrderStatus.values) {
          expect(
            action.isAllowedFrom(status),
            allowed[action]!.contains(status),
            reason: '${action.wire} from ${status.wire}',
          );
        }
      }
    });

    test('an assignment can only be answered once', () {
      // Duplicate acceptance is refused by the server under a row lock; this is
      // only the button never being offered twice. Once the answer has landed
      // the order has left `courier_assigned` and neither action is legal.
      for (final OrderStatus status in OrderStatus.values) {
        if (status == OrderStatus.courierAssigned) continue;
        expect(
          DriverOrderAction.acceptAssignment.isAllowedFrom(status),
          isFalse,
          reason: status.wire,
        );
        expect(
          DriverOrderAction.declineAssignment.isAllowedFrom(status),
          isFalse,
          reason: status.wire,
        );
      }
    });

    test('the two refusals are the two that require a reason', () {
      // Declining sends the order back to dispatch and a failure sends it back
      // to the branch. Both take something away from somebody who is owed an
      // explanation, and the server refuses either without one.
      expect(
        DriverOrderAction.values.where(
          (DriverOrderAction a) => a.requiresReason,
        ),
        <DriverOrderAction>[
          DriverOrderAction.declineAssignment,
          DriverOrderAction.markDeliveryFailed,
        ],
      );
    });

    test('the enum cannot even name a decision that belongs to the store', () {
      final List<String> wires = DriverOrderAction.values
          .map((DriverOrderAction a) => a.wire)
          .toList();
      expect(wires, isNot(contains('cancel')));
      expect(wires, isNot(contains('accept')));
      expect(wires, isNot(contains('retry_delivery')));
    });
  });
}
