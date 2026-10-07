import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/models/quote.dart';

Map<String, Object?> quoteJson({
  int subtotal = 12000,
  int discount = 0,
  int deliveryFee = 1500,
  int minimumOrderAmount = 5000,
  bool meetsMinimum = true,
  bool isBranchOpen = true,
  Object? withinCoverage = true,
  bool canCheckout = true,
  List<Object?> blockers = const <Object?>[],
  Object? coupon,
  Object? couponError,
  String fulfillmentType = 'delivery',
}) => <String, Object?>{
  'branchId': 'abha-central',
  'fulfillmentType': fulfillmentType,
  'items': <Object?>[],
  'totals': <String, Object?>{
    'subtotal': subtotal,
    'discount': discount,
    'taxableAmount': subtotal - discount + deliveryFee,
    'vatAmount': 0,
    'deliveryFee': deliveryFee,
    'total': subtotal - discount + deliveryFee,
  },
  'coupon': coupon,
  'couponError': couponError,
  'minimumOrderAmount': minimumOrderAmount,
  'meetsMinimum': meetsMinimum,
  'isBranchOpen': isBranchOpen,
  'withinCoverage': withinCoverage,
  'canCheckout': canCheckout,
  'blockers': blockers,
};

void main() {
  group('OrderTotals', () {
    test('defaults VAT to 15% inclusive when the server omits the labels', () {
      final Quote quote = Quote.fromJson(quoteJson());
      expect(quote.totals.vatBasisPoints, 1500);
      expect(quote.totals.pricesIncludeVat, isTrue);
    });

    test('carries the VAT labels through when they are sent', () {
      final Map<String, Object?> json = quoteJson();
      (json['totals']! as Map<String, Object?>)
        ..['vatBasisPoints'] = 500
        ..['pricesIncludeVat'] = false;
      final Quote quote = Quote.fromJson(json);
      expect(quote.totals.vatBasisPoints, 500);
      expect(quote.totals.pricesIncludeVat, isFalse);
    });

    test('free delivery and a discount are recognised for their own lines', () {
      final Quote free = Quote.fromJson(
        quoteJson(deliveryFee: 0, discount: 800),
      );
      expect(free.totals.isDeliveryFree, isTrue);
      expect(free.totals.hasDiscount, isTrue);
      final Quote paid = Quote.fromJson(quoteJson());
      expect(paid.totals.isDeliveryFree, isFalse);
      expect(paid.totals.hasDiscount, isFalse);
    });

    test('the zero constructor is a usable initial value', () {
      const OrderTotals zero = OrderTotals.zero();
      expect(zero.total, 0);
      expect(zero.vatBasisPoints, 1500);
      expect(zero.pricesIncludeVat, isTrue);
      expect(zero.isDeliveryFree, isTrue);
      expect(zero.hasDiscount, isFalse);
    });
  });

  group('Quote.shortfallToMinimum', () {
    test('is zero when the discounted subtotal clears the floor', () {
      expect(Quote.fromJson(quoteJson()).shortfallToMinimum, 0);
      expect(
        Quote.fromJson(quoteJson(subtotal: 5000)).shortfallToMinimum,
        0,
        reason: 'exactly on the floor is met',
      );
    });

    test('measures against the discounted subtotal, matching the server', () {
      // A coupon must not be able to slip an order under the branch minimum.
      final Quote quote = Quote.fromJson(
        quoteJson(subtotal: 5500, discount: 1000),
      );
      expect(quote.shortfallToMinimum, 500);
    });

    test('ignores the delivery fee, which is not part of the floor', () {
      final Quote quote = Quote.fromJson(
        quoteJson(subtotal: 4000, deliveryFee: 3000, meetsMinimum: false),
      );
      expect(quote.shortfallToMinimum, 1000);
    });
  });

  group('Quote parsing', () {
    test('withinCoverage is null for pickup, where it is not a question', () {
      final Quote pickup = Quote.fromJson(
        quoteJson(fulfillmentType: 'pickup', withinCoverage: null),
      );
      expect(pickup.fulfillmentType, FulfillmentType.pickup);
      expect(pickup.withinCoverage, isNull);
      expect(Quote.fromJson(quoteJson()).withinCoverage, isTrue);
    });

    test('blockers keep the server order and drop unknown reasons', () {
      final Quote quote = Quote.fromJson(
        quoteJson(
          canCheckout: false,
          blockers: <Object?>[
            'item_issues',
            'sunspots',
            'below_minimum',
            'branch_closed',
          ],
        ),
      );
      expect(quote.blockers, <QuoteBlocker>[
        QuoteBlocker.itemIssues,
        QuoteBlocker.belowMinimum,
        QuoteBlocker.branchClosed,
      ]);
    });

    test('a missing blockers array reads as no blockers', () {
      final Map<String, Object?> json = quoteJson()..remove('blockers');
      expect(Quote.fromJson(json).blockers, isEmpty);
    });

    test('canCheckout is taken from the server, never recomputed', () {
      // The button this app enables and the request the server would accept
      // must not be able to disagree.
      final Quote quote = Quote.fromJson(
        quoteJson(canCheckout: false, blockers: <Object?>['branch_closed']),
      );
      expect(quote.canCheckout, isFalse);
      expect(quote.meetsMinimum, isTrue);
      expect(quote.isBranchOpen, isTrue, reason: 'flags need not explain it');
    });
  });

  group('coupons', () {
    test('an applied coupon reports what it actually took off', () {
      final Quote quote = Quote.fromJson(
        quoteJson(
          discount: 1200,
          coupon: <String, Object?>{
            'code': 'JACK10',
            'discountType': 'percentage',
            'discountValue': 1000,
            'maxDiscountAmount': 2000,
            'minOrderAmount': 5000,
            'discount': 1200,
          },
        ),
      );
      final CouponSummary coupon = quote.coupon!;
      expect(coupon.code, 'JACK10');
      expect(coupon.discountType, DiscountType.percentage);
      expect(coupon.discountValue, 1000, reason: 'basis points: 10%');
      expect(coupon.maxDiscountAmount, 2000);
      expect(coupon.discount, 1200);
      expect(quote.couponError, isNull);
    });

    test('a rejected coupon does not fail the quote', () {
      // The customer still needs to see their total.
      final Quote quote = Quote.fromJson(
        quoteJson(
          couponError: <String, Object?>{
            'code': 'EXPIRED10',
            'message': 'انتهت صلاحية القسيمة',
          },
        ),
      );
      expect(quote.coupon, isNull);
      expect(quote.couponError!.code, 'EXPIRED10');
      expect(quote.canCheckout, isTrue);
      expect(quote.totals.total, 13500);
    });

    test('a fixed coupon omitting its cap reads as uncapped', () {
      final Quote quote = Quote.fromJson(
        quoteJson(
          discount: 500,
          coupon: <String, Object?>{
            'code': 'FLAT5',
            'discountType': 'fixed',
            'discountValue': 500,
            'discount': 500,
          },
        ),
      );
      expect(quote.coupon!.maxDiscountAmount, isNull);
      expect(quote.coupon!.minOrderAmount, 0);
    });
  });
}
