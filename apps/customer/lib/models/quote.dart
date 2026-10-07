import 'cart.dart';
import 'enums.dart';
import 'json.dart';

/// Every number on the summary, decided by the server.
///
/// The client adds none of these up. `total` is not `subtotal - discount + vat +
/// deliveryFee` computed here and hoped to match; it is what the store will
/// charge. [vatBasisPoints] and [pricesIncludeVat] travel with the figures so
/// the VAT line can be *labelled* correctly ("شامل الضريبة" versus a line item)
/// without the app re-deriving the arithmetic and drifting by a halala.
class OrderTotals {
  const OrderTotals({
    required this.subtotal,
    required this.discount,
    required this.taxableAmount,
    required this.vatAmount,
    required this.deliveryFee,
    required this.total,
    required this.vatBasisPoints,
    required this.pricesIncludeVat,
  });

  factory OrderTotals.fromJson(Map<String, Object?> json) => OrderTotals(
    subtotal: json.integer('subtotal'),
    discount: json.integer('discount'),
    taxableAmount: json.integer('taxableAmount'),
    vatAmount: json.integer('vatAmount'),
    deliveryFee: json.integer('deliveryFee'),
    total: json.integer('total'),
    vatBasisPoints: json.integerOr('vatBasisPoints', 1500),
    pricesIncludeVat: json.boolean('pricesIncludeVat', fallback: true),
  );

  const OrderTotals.zero()
    : subtotal = 0,
      discount = 0,
      taxableAmount = 0,
      vatAmount = 0,
      deliveryFee = 0,
      total = 0,
      vatBasisPoints = 1500,
      pricesIncludeVat = true;

  /// All halalas.
  final int subtotal;
  final int discount;
  final int taxableAmount;
  final int vatAmount;
  final int deliveryFee;
  final int total;

  /// 1500 = 15%.
  final int vatBasisPoints;

  /// When true the VAT was extracted from the prices shown, not added on top.
  final bool pricesIncludeVat;

  bool get hasDiscount => discount > 0;
  bool get isDeliveryFree => deliveryFee == 0;
}

/// What a successfully applied coupon took off, and on what terms.
class CouponSummary {
  const CouponSummary({
    required this.code,
    required this.discountType,
    required this.discountValue,
    required this.maxDiscountAmount,
    required this.minOrderAmount,
    required this.discount,
  });

  factory CouponSummary.fromJson(Map<String, Object?> json) => CouponSummary(
    code: json.str('code'),
    discountType: DiscountType.parse(json.str('discountType')),
    discountValue: json.integer('discountValue'),
    maxDiscountAmount: json.integerOrNull('maxDiscountAmount'),
    minOrderAmount: json.integerOr('minOrderAmount', 0),
    discount: json.integer('discount'),
  );

  final String code;
  final DiscountType discountType;

  /// Basis points for a percentage coupon, halalas for a fixed one.
  final int discountValue;

  final int? maxDiscountAmount;
  final int minOrderAmount;

  /// Halalas actually taken off this basket.
  final int discount;
}

/// A rejected coupon does not fail the quote.
///
/// The customer still needs to see their total; the code simply did not apply,
/// and the reason belongs beside the input rather than in place of the summary.
class CouponRejection {
  const CouponRejection({required this.code, required this.message});

  factory CouponRejection.fromJson(Map<String, Object?> json) =>
      CouponRejection(code: json.str('code'), message: json.str('message'));

  final String code;
  final String message;
}

/// The full pre-checkout answer.
///
/// [canCheckout] is computed by the server so no client has to reassemble the
/// rule from its parts - and so the button this app enables and the request the
/// server would accept can never disagree.
class Quote {
  const Quote({
    required this.branchId,
    required this.fulfillmentType,
    required this.items,
    required this.totals,
    required this.coupon,
    required this.couponError,
    required this.minimumOrderAmount,
    required this.meetsMinimum,
    required this.isBranchOpen,
    required this.withinCoverage,
    required this.canCheckout,
    required this.blockers,
  });

  factory Quote.fromJson(Map<String, Object?> json) {
    final Object? rawBlockers = json['blockers'];
    return Quote(
      branchId: json.str('branchId'),
      fulfillmentType: FulfillmentType.parse(json.str('fulfillmentType')),
      items: json.list<CartLine>('items', CartLine.fromJson),
      totals: OrderTotals.fromJson(json.obj('totals')),
      coupon: json.objOrNull('coupon') == null
          ? null
          : CouponSummary.fromJson(json.obj('coupon')),
      couponError: json.objOrNull('couponError') == null
          ? null
          : CouponRejection.fromJson(json.obj('couponError')),
      minimumOrderAmount: json.integerOr('minimumOrderAmount', 0),
      meetsMinimum: json.boolean('meetsMinimum', fallback: true),
      isBranchOpen: json.boolean('isBranchOpen', fallback: true),
      withinCoverage: json['withinCoverage'] is bool
          ? json['withinCoverage']! as bool
          : null,
      canCheckout: json.boolean('canCheckout'),
      blockers: rawBlockers is List<Object?>
          ? rawBlockers
                .whereType<String>()
                .map(QuoteBlocker.parse)
                .whereType<QuoteBlocker>()
                .toList()
          : const <QuoteBlocker>[],
    );
  }

  final String branchId;
  final FulfillmentType fulfillmentType;
  final List<CartLine> items;
  final OrderTotals totals;
  final CouponSummary? coupon;
  final CouponRejection? couponError;

  /// Halalas.
  final int minimumOrderAmount;
  final bool meetsMinimum;
  final bool isBranchOpen;

  /// Null for pickup, where coverage is not a question.
  final bool? withinCoverage;

  final bool canCheckout;

  /// In the order to show them.
  final List<QuoteBlocker> blockers;

  /// What still has to be added to clear the branch minimum. Zero when met.
  ///
  /// Measured against the discounted subtotal, matching the server: a coupon
  /// must not be able to slip an order under the floor.
  int get shortfallToMinimum {
    final int discounted = totals.subtotal - totals.discount;
    return discounted >= minimumOrderAmount
        ? 0
        : minimumOrderAmount - discounted;
  }
}
