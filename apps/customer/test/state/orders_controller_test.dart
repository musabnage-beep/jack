import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/data/order_repository.dart';
import 'package:jack_customer/models/order.dart';
import 'package:jack_customer/state/orders_controller.dart';

import '../support/fake_api.dart';

Map<String, Object?> itemJson(String productId) => <String, Object?>{
  'id': 'oi_$productId',
  'productId': productId,
  'productNameAr': 'صنف $productId',
  'productNameEn': null,
  'productImageUrl': null,
  'sku': 'SKU-$productId',
  'unitPrice': 1999,
  'quantity': 1,
  'lineTotal': 1999,
};

Map<String, Object?> orderJson({
  required String id,
  required List<String> productIds,
  String status = 'delivered',
}) => <String, Object?>{
  'id': id,
  'orderNumber': 'JM-250829-$id',
  'status': status,
  'paymentStatus': 'paid',
  'paymentMethod': 'cod',
  'fulfillmentType': 'delivery',
  'branchId': 'abha-central',
  'customerId': 'cus_1',
  'items': <Object?>[for (final String p in productIds) itemJson(p)],
  'totals': <String, Object?>{
    'subtotal': 1999 * productIds.length,
    'discount': 0,
    'taxableAmount': 1999 * productIds.length,
    'vatAmount': 0,
    'deliveryFee': 0,
    'total': 1999 * productIds.length,
  },
  'couponCode': null,
  'notes': null,
  'placedAt': '2026-08-29T09:30:00.000Z',
  'estimatedReadyAt': null,
  'deliveredAt': null,
  'cancelledAt': null,
  'cancellationReason': null,
};

Map<String, Object?> pageJson(List<Map<String, Object?>> orders) =>
    <String, Object?>{
      'items': orders,
      'page': 1,
      'limit': 20,
      'total': orders.length,
      'totalPages': 1,
      'hasNext': false,
    };

void main() {
  late FakeApi api;
  late OrdersController controller;

  setUp(() {
    api = FakeApi();
    controller = OrdersController(OrderRepository(api.client));
  });

  tearDown(() => controller.dispose());

  group('recentPurchases', () {
    test('is empty before the history has loaded', () {
      expect(controller.recentPurchases(limit: 6), isEmpty);
      expect(api.requests, isEmpty);
    });

    test('offers a product once, from its most recent order', () async {
      api.reply(
        pageJson(<Map<String, Object?>>[
          // Newest first, the way the endpoint returns them.
          orderJson(id: 'ord_3', productIds: <String>['milk', 'bread']),
          orderJson(id: 'ord_2', productIds: <String>['milk']),
          orderJson(id: 'ord_1', productIds: <String>['rice', 'milk']),
        ]),
      );
      await controller.refresh();

      final List<OrderItem> shelf = controller.recentPurchases(limit: 6);
      expect(
        shelf.map((OrderItem item) => item.productId),
        <String>['milk', 'bread', 'rice'],
        reason: 'a weekly staple should take one slot, at the front',
      );
      expect(shelf.first.id, 'oi_milk');
    });

    test('skips cancelled orders', () async {
      // Nothing in a cancelled order was ever delivered, so it is not evidence
      // the customer liked any of it.
      api.reply(
        pageJson(<Map<String, Object?>>[
          orderJson(
            id: 'ord_2',
            productIds: <String>['saffron'],
            status: 'cancelled',
          ),
          orderJson(id: 'ord_1', productIds: <String>['milk']),
        ]),
      );
      await controller.refresh();

      expect(
        controller.recentPurchases(limit: 6).map((OrderItem i) => i.productId),
        <String>['milk'],
      );
    });

    test('stops at the limit, mid-order if need be', () async {
      api.reply(
        pageJson(<Map<String, Object?>>[
          orderJson(id: 'ord_1', productIds: <String>['a', 'b', 'c', 'd', 'e']),
        ]),
      );
      await controller.refresh();

      expect(controller.recentPurchases(limit: 2), hasLength(2));
    });
  });
}
