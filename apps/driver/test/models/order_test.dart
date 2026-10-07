import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/models/enums.dart';
import 'package:jack_driver/models/order.dart';

import '../support/fixtures.dart';

void main() {
  group('Order.fromJson', () {
    test('parses the shared OrderDto, ignoring what a driver may not see', () {
      final Order order = Order.fromJson(orderJson());

      expect(order.id, 'ord_1');
      expect(order.orderNumber, 'JM-250001');
      expect(order.status, OrderStatus.courierAssigned);
      expect(order.paymentMethod, PaymentMethod.cod);
      expect(order.fulfillmentType, FulfillmentType.delivery);
      expect(order.branchId, 'branch_riyadh');
      expect(order.items, hasLength(1));
      expect(order.items.first.quantity, 2);
      expect(order.items.first.lineTotal, 1300);
      expect(order.totals.total, 1300);
      expect(order.placedAt.isUtc, isTrue);
      expect(order.deliveredAt, isNull);
    });

    test(
      'a pickup order has no address and does not crash for want of one',
      () {
        final Order order = Order.fromJson(
          orderJson(fulfillmentType: 'pickup', deliveryAddress: null),
        );
        expect(order.deliveryAddress, isNull);
      },
    );
  });

  test('unitCount sums the quantities, not the lines', () {
    final Order order = Order.fromJson(
      orderJson(
        items: <Map<String, Object?>>[
          orderItemJson(quantity: 2),
          orderItemJson(id: 'item_2', quantity: 3),
        ],
      ),
    );
    expect(order.items, hasLength(2));
    expect(order.unitCount, 5);
  });

  group('cashToCollect', () {
    test('is the total for an unpaid cash order', () {
      final Order order = Order.fromJson(
        orderJson(paymentMethod: 'cod', paymentStatus: 'pending', total: 4200),
      );
      expect(order.cashToCollect, 4200);
    });

    test('is zero once a cash order has somehow been settled', () {
      // Asking for money twice is the failure this guard exists to prevent.
      final Order order = Order.fromJson(
        orderJson(paymentMethod: 'cod', paymentStatus: 'paid'),
      );
      expect(order.cashToCollect, 0);
    });

    test('is zero for every non-cash method', () {
      for (final PaymentMethod method in PaymentMethod.values) {
        if (method.collectsCash) continue;
        final Order order = Order.fromJson(
          orderJson(paymentMethod: method.wire, paymentStatus: 'pending'),
        );
        expect(order.cashToCollect, 0, reason: method.wire);
      }
    });
  });

  group('nextAction', () {
    test('offers exactly one step, and only while the driver holds it', () {
      const Map<OrderStatus, DriverOrderAction?> expected =
          <OrderStatus, DriverOrderAction?>{
            // Null, not `markPickedUp`: an offered order has two answers rather
            // than a next step, and `awaitsAnswer` is what the screen reads.
            OrderStatus.courierAssigned: null,
            OrderStatus.driverAccepted: DriverOrderAction.markAtStore,
            OrderStatus.driverAtStore: DriverOrderAction.markPickedUp,
            OrderStatus.pickedUp: DriverOrderAction.markOutForDelivery,
            OrderStatus.outForDelivery: DriverOrderAction.markArrived,
            OrderStatus.arrived: DriverOrderAction.markDelivered,
            OrderStatus.delivered: null,
            OrderStatus.cancelled: null,
            OrderStatus.deliveryFailed: null,
            OrderStatus.ready: null,
            OrderStatus.pending: null,
            OrderStatus.confirmed: null,
            OrderStatus.preparing: null,
            OrderStatus.deliveryRequested: null,
          };

      for (final OrderStatus status in OrderStatus.values) {
        final Order order = Order.fromJson(orderJson(status: status.wire));
        expect(order.nextAction, expected[status], reason: status.wire);
      }
    });

    test('every step it offers is one the server would accept', () {
      // The button is labelled from a copy of the transition table, so the copy
      // disagreeing with itself would put a driver in front of a button that
      // bounces. The server's own answer is still the only one that counts.
      for (final OrderStatus status in OrderStatus.values) {
        final DriverOrderAction? next = Order.fromJson(
          orderJson(status: status.wire),
        ).nextAction;
        if (next == null) continue;
        expect(next.isAllowedFrom(status), isTrue, reason: status.wire);
      }
    });

    test(
      'it never offers a step that would need a reason it cannot ask for',
      () {
        // The primary button submits with no dialogue. Declining and reporting a
        // failure are reached from their own controls, which collect one.
        for (final OrderStatus status in OrderStatus.values) {
          final DriverOrderAction? next = Order.fromJson(
            orderJson(status: status.wire),
          ).nextAction;
          expect(next?.requiresReason ?? false, isFalse, reason: status.wire);
        }
      },
    );
  });

  test('awaitsAnswer is the offered order and nothing else', () {
    for (final OrderStatus status in OrderStatus.values) {
      final Order order = Order.fromJson(orderJson(status: status.wire));
      expect(
        order.awaitsAnswer,
        status == OrderStatus.courierAssigned,
        reason: status.wire,
      );
    }
  });

  test('canReportFailure only while the order is with the driver', () {
    for (final OrderStatus status in OrderStatus.values) {
      final Order order = Order.fromJson(orderJson(status: status.wire));
      expect(
        order.canReportFailure,
        status.isDriverCarrying,
        reason: status.wire,
      );
    }
  });

  group('customerPhone', () {
    test('is offered only while the delivery is live work', () {
      // The brief's rule: the call button is for authorized active deliveries.
      // A driver scrolling last month has no errand that needs the number.
      for (final OrderStatus status in OrderStatus.values) {
        final Order order = Order.fromJson(orderJson(status: status.wire));
        expect(
          order.customerPhone,
          status.isDriverCarrying ? '+966512345678' : isNull,
          reason: status.wire,
        );
      }
    });

    test('is null when the server has already blanked it', () {
      // The API withholds the number outside the driver's leg by sending an
      // empty string. An empty `tel:` would dial nothing, so the button must
      // not be drawn at all.
      final Order order = Order.fromJson(
        orderJson(
          status: 'arrived',
          deliveryAddress: <String, Object?>{
            ...addressJson(),
            'recipientPhone': '',
          },
        ),
      );

      expect(order.customerPhone, isNull);
    });

    test('is null for an order with no address to call about', () {
      final Order order = Order.fromJson(
        orderJson(
          status: 'arrived',
          fulfillmentType: 'pickup',
          deliveryAddress: null,
        ),
      );

      expect(order.customerPhone, isNull);
    });
  });

  test('the address reads as one line, widest part last', () {
    final Order order = Order.fromJson(orderJson());
    expect(
      order.deliveryAddress!.oneLine,
      'شارع الملك فهد، مبنى 12، شقة 3، حي العليا، الرياض',
    );
  });
}
