import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/enums.dart';

void main() {
  group('wire values', () {
    test('every enum member round-trips through its wire string', () {
      // These strings are the contract with the API and the Prisma schema. A
      // rename here is a silent breaking change, so assert the whole set.
      for (final OrderStatus value in OrderStatus.values) {
        expect(OrderStatus.parse(value.wire), value);
      }
      for (final PaymentStatus value in PaymentStatus.values) {
        expect(PaymentStatus.parse(value.wire), value);
      }
      for (final PaymentMethod value in PaymentMethod.values) {
        expect(PaymentMethod.parse(value.wire), value);
      }
      for (final FulfillmentType value in FulfillmentType.values) {
        expect(FulfillmentType.parse(value.wire), value);
      }
      for (final ProductUnit value in ProductUnit.values) {
        expect(ProductUnit.parse(value.wire), value);
      }
      for (final AddressLabel value in AddressLabel.values) {
        expect(AddressLabel.parse(value.wire), value);
      }
      for (final DiscountType value in DiscountType.values) {
        expect(DiscountType.parse(value.wire), value);
      }
    });

    test('the multi-word statuses are snake_case, matching the server', () {
      expect(OrderStatus.deliveryRequested.wire, 'delivery_requested');
      expect(OrderStatus.courierAssigned.wire, 'courier_assigned');
      expect(OrderStatus.pickedUp.wire, 'picked_up');
      expect(OrderStatus.driverAccepted.wire, 'driver_accepted');
      expect(OrderStatus.driverAtStore.wire, 'driver_at_store');
      expect(OrderStatus.outForDelivery.wire, 'out_for_delivery');
      expect(OrderStatus.deliveryFailed.wire, 'delivery_failed');
      expect(PaymentStatus.partiallyRefunded.wire, 'partially_refunded');
      expect(PaymentMethod.applePay.wire, 'apple_pay');
      expect(PaymentMethod.stcPay.wire, 'stc_pay');
    });

    test('an unknown value falls back instead of throwing', () {
      // A server that adds a status must not crash an app that has not shipped.
      expect(OrderStatus.parse('teleported'), OrderStatus.pending);
      expect(PaymentStatus.parse('teleported'), PaymentStatus.pending);
      expect(PaymentMethod.parse('crypto'), PaymentMethod.cod);
      expect(FulfillmentType.parse('drone'), FulfillmentType.delivery);
      expect(ProductUnit.parse('bushel'), ProductUnit.piece);
      expect(AddressLabel.parse('boat'), AddressLabel.other);
      expect(DiscountType.parse('bogof'), DiscountType.fixed);
    });

    test('no driver status reaches the customer as its own milestone', () {
      // This assertion used to say something stronger: that no status was named
      // after an actor at all. `driver_accepted` ended that, and for a reason
      // worth the exception - an assignment a driver has not answered is a real
      // and distinct state of the order, and collapsing it into "assigned" was
      // what made a silent reassignment possible in the first place.
      //
      // What survives is the part this app cares about. A driver saying yes is
      // the branch's news, not the customer's, so every `driver_*` status maps
      // onto a milestone named after the order rather than earning one of its
      // own. The customer still needs no driver vocabulary to follow a
      // delivery, which is what the original assertion was really protecting.
      final Iterable<OrderStatus> driverStatuses = OrderStatus.values.where(
        (OrderStatus s) => s.wire.contains('driver'),
      );

      expect(driverStatuses, isNotEmpty);
      for (final OrderStatus status in driverStatuses) {
        expect(
          customerTrackingSteps,
          isNot(contains(status)),
          reason: status.wire,
        );
      }
      expect(
        customerTrackingSteps.map((OrderStatus s) => s.wire),
        isNot(contains(matches(RegExp('driver')))),
      );
    });
  });

  group('customerStep', () {
    test('every status resolves to a milestone or to nowhere', () {
      for (final OrderStatus status in OrderStatus.values) {
        final int step = status.customerStep;
        expect(step, greaterThanOrEqualTo(-1), reason: status.wire);
        expect(
          step,
          lessThan(customerTrackingSteps.length),
          reason: status.wire,
        );
      }
    });

    test('each milestone reports its own position', () {
      for (int i = 0; i < customerTrackingSteps.length; i++) {
        expect(customerTrackingSteps[i].customerStep, i);
      }
    });

    test('the whole dispatch leg shares one milestone', () {
      // Which driver is carrying the order, and whether one of them handed it
      // back, is the store's business. The customer is waiting for one thing.
      const List<OrderStatus> dispatch = <OrderStatus>[
        OrderStatus.ready,
        OrderStatus.deliveryRequested,
        OrderStatus.courierAssigned,
        OrderStatus.driverAccepted,
        OrderStatus.driverAtStore,
        OrderStatus.pickedUp,
      ];
      for (final OrderStatus status in dispatch) {
        expect(status.customerStep, 3, reason: status.wire);
      }
    });

    test('a decline cannot make the stepper run backwards', () {
      // `decline_assignment` sends the order from `courier_assigned` back to
      // `delivery_requested`. The customer must not see a tick disappear.
      expect(
        OrderStatus.deliveryRequested.customerStep,
        OrderStatus.courierAssigned.customerStep,
      );
    });

    test('arriving is not a milestone - the handover is', () {
      expect(
        OrderStatus.arrived.customerStep,
        OrderStatus.outForDelivery.customerStep,
      );
      expect(
        OrderStatus.arrived.customerStep,
        lessThan(OrderStatus.delivered.customerStep),
      );
    });

    test('an order off the track reports no milestone at all', () {
      expect(OrderStatus.cancelled.customerStep, -1);
      expect(OrderStatus.deliveryFailed.customerStep, -1);
    });

    test('it never goes backwards along the lifecycle', () {
      // The forward path, in order. Each step must be at least as far along as
      // the one before it.
      const List<OrderStatus> lifecycle = <OrderStatus>[
        OrderStatus.pending,
        OrderStatus.confirmed,
        OrderStatus.preparing,
        OrderStatus.ready,
        OrderStatus.deliveryRequested,
        OrderStatus.courierAssigned,
        OrderStatus.driverAccepted,
        OrderStatus.driverAtStore,
        OrderStatus.pickedUp,
        OrderStatus.outForDelivery,
        OrderStatus.arrived,
        OrderStatus.delivered,
      ];
      for (int i = 1; i < lifecycle.length; i++) {
        expect(
          lifecycle[i].customerStep,
          greaterThanOrEqualTo(lifecycle[i - 1].customerStep),
          reason: '${lifecycle[i - 1].wire} -> ${lifecycle[i].wire}',
        );
      }
    });
  });

  group('OrderStatus lifecycle', () {
    test('only delivered and cancelled are terminal', () {
      expect(
        OrderStatus.values.where((OrderStatus s) => s.isTerminal),
        <OrderStatus>[OrderStatus.delivered, OrderStatus.cancelled],
      );
    });

    test('delivery_failed stays open, because an employee can retry', () {
      expect(OrderStatus.deliveryFailed.isOpen, isTrue);
      expect(OrderStatus.deliveryFailed.isTerminal, isFalse);
    });

    test('isOpen is exactly the negation of isTerminal', () {
      for (final OrderStatus value in OrderStatus.values) {
        expect(value.isOpen, !value.isTerminal);
      }
    });
  });

  group('the tracking window', () {
    test('is exactly the two statuses a driver is on the road in', () {
      expect(
        OrderStatus.values.where((OrderStatus s) => s.isTracked).toSet(),
        <OrderStatus>{OrderStatus.outForDelivery, OrderStatus.arrived},
      );
    });

    test('is shut before the order leaves the branch', () {
      // `picked_up` is the last status before the ride, and a customer has no
      // business watching a driver walk around a stockroom.
      for (final OrderStatus status in <OrderStatus>[
        OrderStatus.ready,
        OrderStatus.deliveryRequested,
        OrderStatus.courierAssigned,
        OrderStatus.driverAccepted,
        OrderStatus.driverAtStore,
        OrderStatus.pickedUp,
      ]) {
        expect(status.isTracked, isFalse, reason: status.wire);
      }
    });

    test('is not "still open", which would leak a failed delivery', () {
      // The trap this exists to avoid. `delivery_failed` is open - the branch
      // can send somebody out again - and a window derived from `isOpen` would
      // leave the customer following a driver who is no longer coming to them.
      expect(OrderStatus.deliveryFailed.isOpen, isTrue);
      expect(OrderStatus.deliveryFailed.isTracked, isFalse);
    });

    test('is shut once the order is delivered or cancelled', () {
      expect(OrderStatus.delivered.isTracked, isFalse);
      expect(OrderStatus.cancelled.isTracked, isFalse);
    });
  });

  group('PaymentMethod', () {
    test('cash on delivery is the only offline method', () {
      expect(
        PaymentMethod.values.where((PaymentMethod m) => m.isOffline),
        <PaymentMethod>[PaymentMethod.cod],
      );
    });

    test('there is no separate mada method: mada runs on the card rail', () {
      expect(
        PaymentMethod.values.map((PaymentMethod m) => m.wire),
        isNot(contains('mada')),
      );
    });
  });

  group('nullable parsers', () {
    test('CartLineIssue keeps its three distinct reasons and answers null', () {
      expect(CartLineIssue.parse(null), isNull);
      expect(CartLineIssue.parse('fine'), isNull);
      for (final CartLineIssue value in CartLineIssue.values) {
        expect(CartLineIssue.parse(value.wire), value);
      }
      // "out of stock" must never be shown for something simply delisted.
      expect(CartLineIssue.parse('unavailable'), CartLineIssue.unavailable);
      expect(CartLineIssue.parse('out_of_stock'), CartLineIssue.outOfStock);
    });

    test(
      'QuoteBlocker drops an unrecognised reason rather than inventing one',
      () {
        expect(QuoteBlocker.parse('nonsense'), isNull);
        for (final QuoteBlocker value in QuoteBlocker.values) {
          expect(QuoteBlocker.parse(value.wire), value);
        }
      },
    );
  });

  group('AppLocale', () {
    test('defaults to Arabic for anything that is not "en"', () {
      expect(AppLocale.parse('en'), AppLocale.en);
      expect(AppLocale.parse('ar'), AppLocale.ar);
      expect(AppLocale.parse(null), AppLocale.ar);
      // Never `ar_SA` on the wire.
      expect(AppLocale.parse('ar_SA'), AppLocale.ar);
      expect(AppLocale.ar.wire, 'ar');
    });
  });
}
