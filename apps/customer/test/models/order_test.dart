import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/models/order.dart';

Map<String, Object?> orderJson({
  String status = 'preparing',
  String paymentStatus = 'pending',
  String paymentMethod = 'card',
  String fulfillmentType = 'delivery',
  Object? deliveryAddress = _absent,
  List<Object?>? items,
  Object? deliveryCode = _absent,
}) => <String, Object?>{
  'id': 'ord_1',
  'orderNumber': 'JM-250829-0007',
  'status': status,
  'paymentStatus': paymentStatus,
  'paymentMethod': paymentMethod,
  'fulfillmentType': fulfillmentType,
  'branchId': 'abha-central',
  'customerId': 'cus_1',
  'items':
      items ??
      <Object?>[
        <String, Object?>{
          'id': 'oi_1',
          'productId': 'p_1',
          'productNameAr': 'تمر سكري',
          'productNameEn': 'Sukkari dates',
          'productImageUrl': null,
          'sku': 'SKU-1',
          'unitPrice': 1999,
          'quantity': 2,
          'lineTotal': 3998,
        },
        <String, Object?>{
          'id': 'oi_2',
          'productId': 'p_2',
          'productNameAr': 'حليب طازج',
          'productNameEn': '',
          'productImageUrl': null,
          'sku': 'SKU-2',
          'unitPrice': 550,
          'quantity': 3,
          'lineTotal': 1650,
        },
      ],
  'totals': <String, Object?>{
    'subtotal': 5648,
    'discount': 0,
    'taxableAmount': 4911,
    'vatAmount': 737,
    'deliveryFee': 0,
    'total': 5648,
  },
  'couponCode': null,
  'notes': null,
  if (deliveryAddress != _absent) 'deliveryAddress': deliveryAddress,
  if (deliveryCode != _absent) 'deliveryCode': deliveryCode,
  'placedAt': '2026-08-29T09:30:00.000Z',
  'estimatedReadyAt': null,
  'deliveredAt': null,
  'cancelledAt': null,
  'cancellationReason': null,
};

const Object _absent = Object();

void main() {
  group('OrderItem', () {
    test('is a frozen snapshot, priced as charged', () {
      final Order order = Order.fromJson(orderJson());
      final OrderItem first = order.items.first;
      expect(first.unitPrice, 1999);
      expect(first.quantity, 2);
      expect(first.lineTotal, 3998);
      expect(first.sku, 'SKU-1');
    });

    test('falls back to Arabic when the English name is missing or empty', () {
      final Order order = Order.fromJson(orderJson());
      expect(order.items.first.name(AppLocale.en), 'Sukkari dates');
      expect(order.items.first.name(AppLocale.ar), 'تمر سكري');
      // An empty string is not a translation.
      expect(order.items[1].name(AppLocale.en), 'حليب طازج');
    });
  });

  group('Order', () {
    test('unitCount sums units, not lines', () {
      expect(Order.fromJson(orderJson()).unitCount, 5);
      expect(Order.fromJson(orderJson()).items.length, 2);
    });

    test('a half-written address reads as no address at all', () {
      // Latitude 0 is a real place in the Gulf of Guinea; sending a map there
      // is worse than showing nothing.
      expect(Order.fromJson(orderJson()).deliveryAddress, isNull);
      expect(
        Order.fromJson(orderJson(deliveryAddress: null)).deliveryAddress,
        isNull,
      );
      final Order withAddress = Order.fromJson(
        orderJson(
          deliveryAddress: <String, Object?>{
            'recipientName': 'مصعب',
            'recipientPhone': '+966512345678',
            'city': 'أبها',
            'district': 'المنسك',
            'street': 'طريق الملك فهد',
            'buildingNo': '12',
            'apartmentNo': null,
            'notes': null,
            'latitude': 18.2164,
            'longitude': 42.5053,
          },
        ),
      );
      expect(withAddress.deliveryAddress, isNotNull);
      expect(withAddress.deliveryAddress!.summary, contains('مبنى 12'));
      expect(withAddress.deliveryAddress!.summary, isNot(contains('شقة')));
    });

    test('isDelivery follows the fulfillment type', () {
      expect(Order.fromJson(orderJson()).isDelivery, isTrue);
      expect(
        Order.fromJson(orderJson(fulfillmentType: 'pickup')).isDelivery,
        isFalse,
      );
    });

    test('carries the delivery code only while the server sends one', () {
      // The model does not decide when a code is live. The server sends digits
      // while this customer's own driver is at the door and null the rest of the
      // time, and a client that kept the last one it saw would leave a dead code
      // on screen for half an hour after the handover.
      expect(
        Order.fromJson(
          orderJson(status: 'arrived', deliveryCode: '4071'),
        ).deliveryCode,
        '4071',
      );
      expect(
        Order.fromJson(
          orderJson(status: 'arrived', deliveryCode: null),
        ).deliveryCode,
        isNull,
      );
      // The ordinary case: the field is simply not in the payload. A parser that
      // required it would break the orders list, which never sends it at all.
      expect(Order.fromJson(orderJson()).deliveryCode, isNull);
    });

    test('isTrackable stops once the order is finished either way', () {
      expect(Order.fromJson(orderJson(status: 'pending')).isTrackable, isTrue);
      expect(
        Order.fromJson(orderJson(status: 'out_for_delivery')).isTrackable,
        isTrue,
      );
      // Still worth watching: an employee can retry a failed delivery.
      expect(
        Order.fromJson(orderJson(status: 'delivery_failed')).isTrackable,
        isTrue,
      );
      expect(
        Order.fromJson(orderJson(status: 'delivered')).isTrackable,
        isFalse,
      );
      expect(
        Order.fromJson(orderJson(status: 'cancelled')).isTrackable,
        isFalse,
      );
    });
  });

  group('Order.awaitsPayment', () {
    test('is true for an unpaid online order that is still live', () {
      expect(Order.fromJson(orderJson()).awaitsPayment, isTrue);
      expect(
        Order.fromJson(orderJson(paymentStatus: 'failed')).awaitsPayment,
        isTrue,
        reason: 'a declined card can be retried',
      );
    });

    test('is false once the money is in', () {
      for (final String settled in <String>[
        'authorized',
        'paid',
        'refunded',
        'partially_refunded',
      ]) {
        expect(
          Order.fromJson(orderJson(paymentStatus: settled)).awaitsPayment,
          isFalse,
          reason: settled,
        );
      }
    });

    test('is never true for cash on delivery', () {
      // Cash is settled by the employee at the door; there is nothing the
      // customer can act on from this app.
      expect(
        Order.fromJson(orderJson(paymentMethod: 'cod')).awaitsPayment,
        isFalse,
      );
      expect(
        Order.fromJson(
          orderJson(paymentMethod: 'cod', paymentStatus: 'failed'),
        ).awaitsPayment,
        isFalse,
      );
    });

    test('is false on a cancelled order, however it was to be paid', () {
      expect(
        Order.fromJson(orderJson(status: 'cancelled')).awaitsPayment,
        isFalse,
      );
    });
  });

  group('OrderStatusEvent', () {
    test('the first event has no from-status', () {
      final OrderStatusEvent birth =
          OrderStatusEvent.fromJson(<String, Object?>{
            'id': 'ev_1',
            'orderId': 'ord_1',
            'fromStatus': null,
            'toStatus': 'pending',
            'actorRole': 'customer',
            'note': null,
            'createdAt': '2026-08-29T09:30:00.000Z',
          });
      expect(birth.fromStatus, isNull);
      expect(birth.toStatus, OrderStatus.pending);
    });

    test('a later event carries both ends of the transition', () {
      final OrderStatusEvent moved =
          OrderStatusEvent.fromJson(<String, Object?>{
            'id': 'ev_2',
            'orderId': 'ord_1',
            'fromStatus': 'ready',
            'toStatus': 'delivery_requested',
            'actorRole': 'employee',
            'note': 'جاهز للتوصيل',
            'createdAt': '2026-08-29T10:05:00.000Z',
          });
      expect(moved.fromStatus, OrderStatus.ready);
      expect(moved.toStatus, OrderStatus.deliveryRequested);
      expect(moved.actorRole, 'employee');
    });
  });
}
