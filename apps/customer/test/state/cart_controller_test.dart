import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/api/api_exception.dart';
import 'package:jack_customer/data/cart_repository.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/state/async_value.dart';
import 'package:jack_customer/state/cart_controller.dart';

import '../support/fake_api.dart';

Map<String, Object?> lineJson({
  String productId = 'p_1',
  int quantity = 2,
  int unitPrice = 1999,
  String? issue,
}) => <String, Object?>{
  'id': 'cl_$productId',
  'productId': productId,
  'name': <String, Object?>{'ar': 'تمر سكري', 'en': 'Sukkari dates'},
  'sku': 'SKU-$productId',
  'imageUrl': null,
  'unit': 'piece',
  'quantity': quantity,
  'unitPrice': unitPrice,
  'lineTotal': unitPrice * quantity,
  'availableQuantity': issue == null ? 40 : 1,
  'issue': issue,
};

Map<String, Object?> cartJson({
  String branchId = 'abha-central',
  List<Object?>? items,
  bool hasIssues = false,
}) {
  final List<Object?> lines = items ?? <Object?>[lineJson()];
  return <String, Object?>{
    'id': lines.isEmpty ? null : 'cart_1',
    'branchId': branchId,
    'items': lines,
    'itemCount': lines.length,
    'unitCount': lines.length * 2,
    'subtotal': 1999 * 2 * lines.length,
    'hasIssues': hasIssues,
  };
}

Map<String, Object?> quoteJson({
  bool canCheckout = true,
  Object? coupon,
  Object? couponError,
  List<Object?> blockers = const <Object?>[],
}) => <String, Object?>{
  'branchId': 'abha-central',
  'fulfillmentType': 'delivery',
  'items': <Object?>[],
  'totals': <String, Object?>{
    'subtotal': 3998,
    'discount': 0,
    'taxableAmount': 3998,
    'vatAmount': 521,
    'deliveryFee': 0,
    'total': 3998,
  },
  'coupon': coupon,
  'couponError': couponError,
  'minimumOrderAmount': 2000,
  'meetsMinimum': true,
  'isBranchOpen': true,
  'withinCoverage': true,
  'canCheckout': canCheckout,
  'blockers': blockers,
};

void main() {
  late FakeApi api;
  late CartController controller;

  setUp(() {
    api = FakeApi();
    controller = CartController(CartRepository(api.client));
  });

  tearDown(() => controller.dispose());

  Future<void> attach({String branchId = 'abha-central'}) async {
    api.reply(cartJson(branchId: branchId));
    await controller.setBranch(branchId);
  }

  group('setBranch', () {
    test('with no branch leaves the cart idle and asks for nothing', () async {
      await controller.setBranch(null);
      expect(controller.cart, isA<AsyncIdle<dynamic>>());
      expect(api.requests, isEmpty);
    });

    test('loads the server cart for the branch', () async {
      await attach();
      expect(controller.cart, isA<AsyncData<dynamic>>());
      expect(controller.itemCount, 1);
      expect(controller.isEmpty, isFalse);
      expect(api.requests.single.path, endsWith('/cart'));
      expect(api.requests.single.query('branchId'), 'abha-central');
    });

    test('re-selecting the same branch does not refetch', () async {
      await attach();
      await controller.setBranch('abha-central');
      expect(api.requests, hasLength(1));
    });

    test(
      'changing branch discards the old cart rather than re-pricing it',
      () async {
        // The same product has a different price and a different shelf in a
        // different store, so the previous lines are not this branch's basket.
        await attach();
        api.reply(cartJson(branchId: 'khamis', items: <Object?>[]));
        await controller.setBranch('khamis');
        expect(controller.isEmpty, isTrue);
        expect(controller.cart.valueOrNull!.branchId, 'khamis');
        expect(api.requests.last.query('branchId'), 'khamis');
      },
    );

    test('detaching from a branch clears the cart back to idle', () async {
      await attach();
      await controller.setBranch(null);
      expect(controller.cart, isA<AsyncIdle<dynamic>>());
      expect(controller.itemCount, 0);
      expect(controller.isEmpty, isTrue);
    });
  });

  group('load', () {
    test(
      'a failed load surfaces the error rather than an empty cart',
      () async {
        api.replyError(503, ErrorCodes.upstreamUnavailable, 'الخدمة غير متاحة');
        await controller.setBranch('abha-central');
        expect(controller.cart, isA<AsyncFailure<dynamic>>());
        expect(
          controller.cart.errorOrNull!.code,
          ErrorCodes.upstreamUnavailable,
        );
        expect(controller.cart.errorOrNull!.isRetryable, isTrue);
      },
    );

    test('a refresh keeps the previous cart on screen while it runs', () async {
      await attach();
      api.reply(cartJson());
      final Future<void> pending = controller.load();
      expect(controller.cart, isA<AsyncRefreshing<dynamic>>());
      expect(controller.cart.valueOrNull, isNotNull);
      await pending;
      expect(controller.cart, isA<AsyncData<dynamic>>());
    });

    test('does nothing at all when no branch has been chosen', () async {
      await controller.load();
      expect(api.requests, isEmpty);
      expect(controller.cart, isA<AsyncIdle<dynamic>>());
    });
  });

  group('mutations', () {
    test('the reply is the new cart, not a patch of the local copy', () async {
      await attach();
      api.reply(
        cartJson(
          items: <Object?>[
            lineJson(quantity: 3),
            lineJson(productId: 'p_2'),
          ],
        ),
      );
      await controller.add('p_2');
      expect(controller.itemCount, 2);
      expect(controller.cart.valueOrNull!.quantityOf('p_1'), 3);
      expect(api.requests.last.method, 'POST');
      expect(api.requests.last.body, <String, Object?>{
        'productId': 'p_2',
        'quantity': 1,
      });
    });

    test('an add can succeed and still come back carrying an issue', () async {
      // The add worked; the shelf is short. Both are true at once.
      await attach();
      api.reply(
        cartJson(
          items: <Object?>[lineJson(issue: 'insufficient_stock')],
          hasIssues: true,
        ),
      );
      await controller.add('p_1', quantity: 40);
      expect(controller.lastError, isNull);
      expect(controller.cart.valueOrNull!.hasIssues, isTrue);
      expect(
        controller.cart.valueOrNull!.items.single.issue,
        CartLineIssue.insufficientStock,
      );
    });

    test('only the changing row is pending, never the whole list', () async {
      await attach();
      api.reply(cartJson());
      final Future<void> pending = controller.add('p_1');
      expect(controller.isPending('p_1'), isTrue);
      expect(controller.isPending('p_2'), isFalse);
      await pending;
      expect(controller.isPending('p_1'), isFalse);
      expect(controller.pendingProductIds, isEmpty);
    });

    test('a second tap on a row already in flight is ignored', () async {
      await attach();
      api.reply(cartJson());
      final Future<void> first = controller.add('p_1');
      await controller.add('p_1');
      await first;
      expect(
        api.requests.where((RecordedRequest r) => r.method == 'POST'),
        hasLength(1),
      );
    });

    test(
      'setQuantity sends the exact quantity, and zero removes the line',
      () async {
        await attach();
        api.reply(cartJson(items: <Object?>[]));
        await controller.setQuantity('p_1', 0);
        expect(api.requests.last.method, 'PATCH');
        expect(api.requests.last.path, endsWith('/cart/items/p_1'));
        expect(api.requests.last.body, <String, Object?>{'quantity': 0});
        expect(controller.isEmpty, isTrue);
      },
    );

    test('remove deletes the line', () async {
      await attach();
      api.reply(cartJson(items: <Object?>[]));
      await controller.remove('p_1');
      expect(api.requests.last.method, 'DELETE');
      expect(api.requests.last.path, endsWith('/cart/items/p_1'));
      expect(controller.isEmpty, isTrue);
    });

    test('a failed mutation leaves the cart intact and reports once', () async {
      await attach();
      api.replyError(
        409,
        ErrorCodes.insufficientStock,
        'الكمية غير متوفرة',
        items: <Object?>[
          <String, Object?>{
            'productId': 'p_1',
            'requested': 99,
            'available': 3,
          },
        ],
      );
      await controller.add('p_1', quantity: 99);

      expect(controller.cart, isA<AsyncData<dynamic>>());
      expect(controller.itemCount, 1, reason: 'the basket did not change');
      expect(controller.isPending('p_1'), isFalse);

      final ApiException error = controller.takeError()!;
      expect(error.code, ErrorCodes.insufficientStock);
      expect(error.items.single.available, 3);
      // One-shot: a snackbar must not reappear on the next rebuild.
      expect(controller.takeError(), isNull);
      expect(controller.lastError, isNull);
    });
  });

  group('quote', () {
    test(
      'is cleared by any mutation, so no total outlives its basket',
      () async {
        await attach();
        api.reply(quoteJson());
        await controller.refreshQuote();
        expect(controller.quote!.valueOrNull!.canCheckout, isTrue);

        api.reply(cartJson(items: <Object?>[lineJson(quantity: 3)]));
        await controller.add('p_1');
        expect(controller.quote, isNull);
      },
    );

    test('a rejected coupon does not fail the quote', () async {
      // The customer still needs their total; the message belongs beside the
      // code they typed.
      await attach();
      api.reply(
        quoteJson(
          couponError: <String, Object?>{
            'code': 'EXPIRED10',
            'message': 'انتهت صلاحية القسيمة',
          },
        ),
      );
      await controller.refreshQuote(couponCode: ' expired10 ');

      expect(controller.quote, isA<AsyncData<dynamic>>());
      expect(controller.quote!.valueOrNull!.couponError!.code, 'EXPIRED10');
      expect(controller.quote!.valueOrNull!.totals.total, 3998);
      // Trimmed and upper-cased before it leaves, so the server sees one form.
      expect(
        (api.requests.last.body! as Map<String, Object?>)['couponCode'],
        'EXPIRED10',
      );
    });

    test('an empty coupon field is omitted rather than sent blank', () async {
      await attach();
      api.reply(quoteJson());
      await controller.refreshQuote(couponCode: '   ');
      final Map<String, Object?> body =
          api.requests.last.body! as Map<String, Object?>;
      expect(body.containsKey('couponCode'), isFalse);
      expect(body['fulfillmentType'], 'delivery');
      expect(body.containsKey('addressId'), isFalse);
    });

    test(
      'pickup sends its own fulfillment type and any chosen address',
      () async {
        await attach();
        api.reply(quoteJson());
        await controller.refreshQuote(
          fulfillmentType: FulfillmentType.pickup,
          addressId: 'addr_1',
        );
        final Map<String, Object?> body =
            api.requests.last.body! as Map<String, Object?>;
        expect(body['fulfillmentType'], 'pickup');
        expect(body['addressId'], 'addr_1');
      },
    );

    test('a failed quote is a failure, not a stale total', () async {
      await attach();
      api.replyError(409, ErrorCodes.branchClosed, 'الفرع مغلق حالياً');
      await controller.refreshQuote();
      expect(controller.quote, isA<AsyncFailure<dynamic>>());
      expect(controller.quote!.errorOrNull!.code, ErrorCodes.branchClosed);
    });

    test('blockers arrive in the order the server listed them', () async {
      await attach();
      api.reply(
        quoteJson(
          canCheckout: false,
          blockers: <Object?>['item_issues', 'below_minimum'],
        ),
      );
      await controller.refreshQuote();
      expect(controller.quote!.valueOrNull!.blockers, <QuoteBlocker>[
        QuoteBlocker.itemIssues,
        QuoteBlocker.belowMinimum,
      ]);
    });
  });

  group('clear and onOrderPlaced', () {
    test('clear empties the cart after the server confirms', () async {
      await attach();
      api.reply(null, status: 204);
      await controller.clear();
      expect(controller.isEmpty, isTrue);
      expect(controller.quote, isNull);
      expect(api.requests.last.method, 'DELETE');
      expect(api.requests.last.path, endsWith('/cart'));
    });

    test('a failed clear keeps the cart and reports the error', () async {
      await attach();
      api.replyError(500, ErrorCodes.internalError, 'حدث خطأ غير متوقع.');
      await controller.clear();
      expect(controller.isEmpty, isFalse);
      expect(controller.takeError()!.code, ErrorCodes.internalError);
    });

    test(
      'onOrderPlaced drops the local copy without another round trip',
      () async {
        // The server already emptied the cart at checkout; the badge must not
        // keep counting items that are now on a delivery run.
        await attach();
        final int before = api.requests.length;
        controller.onOrderPlaced();
        expect(controller.isEmpty, isTrue);
        expect(controller.itemCount, 0);
        expect(controller.quote, isNull);
        expect(api.requests, hasLength(before));
      },
    );
  });

  test('every state change notifies exactly once per settled step', () async {
    int notifications = 0;
    controller.addListener(() => notifications++);

    await attach();
    // setBranch: the empty placeholder, then load's busy, then load's result.
    expect(notifications, 3);

    api.reply(cartJson());
    await controller.add('p_1');
    // The mutation: pending on, then settled.
    expect(notifications, 5);
  });
}
