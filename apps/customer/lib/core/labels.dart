/// Arabic display text for the wire enums.
///
/// Kept out of `models/enums.dart` on purpose: those types mirror the contract
/// and must stay free of presentation, or a copy change would look like a
/// protocol change in review.
///
/// The whole UI is Arabic, matching the two dashboards. Bilingual *content* -
/// product and category names - is a different problem and is resolved through
/// `LocalizedText.resolve(locale)`; these are the app's own words.
library;

import 'package:flutter/material.dart';

import '../models/enums.dart';

extension OrderStatusLabel on OrderStatus {
  String get label => switch (this) {
    OrderStatus.pending => 'بانتظار التأكيد',
    OrderStatus.confirmed => 'تم التأكيد',
    OrderStatus.preparing => 'قيد التجهيز',
    OrderStatus.ready => 'جاهز',
    OrderStatus.deliveryRequested => 'بانتظار مندوب',
    // A customer is told a driver is coming, and is not told whether that
    // driver has tapped "accept" yet, nor whether they are standing at the
    // counter. The three are one fact from the doorstep, and reporting the
    // difference would turn a decline and a reassignment - ordinary dispatch
    // churn the branch handles in seconds - into something the customer
    // watches happen to them.
    OrderStatus.courierAssigned ||
    OrderStatus.driverAccepted ||
    OrderStatus.driverAtStore => 'تم تعيين المندوب',
    OrderStatus.pickedUp => 'تم الاستلام من الفرع',
    OrderStatus.outForDelivery => 'في الطريق إليك',
    OrderStatus.arrived => 'المندوب عند بابك',
    OrderStatus.delivered => 'تم التسليم',
    OrderStatus.cancelled => 'ملغي',
    OrderStatus.deliveryFailed => 'تعذر التسليم',
  };

  /// What the customer is waiting for, in the present tense, for the tracking
  /// header. Empty once there is nothing left to wait for.
  ///
  /// `delivered` is the exception and says so in the past tense, because the end
  /// of the wait is itself worth a sentence: a header that empties out the moment
  /// a driver walks away leaves the one screen the customer opened to check on
  /// their order saying nothing about the thing that just happened to it.
  /// `cancelled` stays empty because the timeline already says so, in red.
  String get progressLine => switch (this) {
    OrderStatus.pending => 'نراجع طلبك الآن',
    OrderStatus.confirmed => 'تم قبول طلبك وسنبدأ التجهيز',
    OrderStatus.preparing => 'نجهّز طلبك في الفرع',
    OrderStatus.ready => 'طلبك جاهز',
    OrderStatus.deliveryRequested => 'نرتّب توصيل طلبك',
    OrderStatus.courierAssigned ||
    OrderStatus.driverAccepted ||
    OrderStatus.driverAtStore => 'المندوب في طريقه إلى الفرع',
    OrderStatus.pickedUp => 'استلم المندوب طلبك',
    OrderStatus.outForDelivery => 'المندوب في طريقه إليك',
    OrderStatus.arrived => 'المندوب وصل، وهو بانتظارك',
    OrderStatus.delivered => 'تم تسليم طلبك بنجاح',
    OrderStatus.cancelled => '',
    OrderStatus.deliveryFailed => 'سنعاود المحاولة، وسيتواصل معك الفرع',
  };

  IconData get icon => switch (this) {
    OrderStatus.pending => Icons.hourglass_empty_rounded,
    OrderStatus.confirmed => Icons.check_circle_outline_rounded,
    OrderStatus.preparing => Icons.inventory_2_outlined,
    OrderStatus.ready => Icons.shopping_bag_outlined,
    OrderStatus.deliveryRequested => Icons.local_shipping_outlined,
    OrderStatus.courierAssigned ||
    OrderStatus.driverAccepted ||
    OrderStatus.driverAtStore => Icons.person_pin_circle_outlined,
    OrderStatus.pickedUp => Icons.moving_rounded,
    OrderStatus.outForDelivery => Icons.delivery_dining_rounded,
    OrderStatus.arrived => Icons.doorbell_outlined,
    OrderStatus.delivered => Icons.task_alt_rounded,
    OrderStatus.cancelled => Icons.cancel_outlined,
    OrderStatus.deliveryFailed => Icons.report_gmailerrorred_rounded,
  };
}

extension PaymentStatusLabel on PaymentStatus {
  String get label => switch (this) {
    PaymentStatus.pending => 'بانتظار الدفع',
    PaymentStatus.authorized => 'محجوز',
    PaymentStatus.paid => 'مدفوع',
    PaymentStatus.failed => 'فشل الدفع',
    PaymentStatus.refunded => 'مسترد',
    PaymentStatus.partiallyRefunded => 'مسترد جزئياً',
  };
}

extension PaymentMethodLabel on PaymentMethod {
  String get label => switch (this) {
    // Named for what the customer recognises: mada runs on the card rail,
    // so a single "بطاقة" covers both and a separate mada button would
    // imply a separate settlement path that does not exist.
    PaymentMethod.card => 'بطاقة مدى أو ائتمانية',
    PaymentMethod.applePay => 'Apple Pay',
    PaymentMethod.stcPay => 'STC Pay',
    PaymentMethod.wallet => 'محفظة جاك',
    PaymentMethod.cod => 'الدفع عند الاستلام',
  };

  IconData get icon => switch (this) {
    PaymentMethod.card => Icons.credit_card_rounded,
    PaymentMethod.applePay => Icons.apple_rounded,
    PaymentMethod.stcPay => Icons.phone_iphone_rounded,
    PaymentMethod.wallet => Icons.account_balance_wallet_outlined,
    PaymentMethod.cod => Icons.payments_outlined,
  };
}

extension FulfillmentTypeLabel on FulfillmentType {
  String get label => switch (this) {
    FulfillmentType.delivery => 'توصيل',
    FulfillmentType.pickup => 'استلام من الفرع',
  };
}

extension ProductUnitLabel on ProductUnit {
  /// The short form that sits beside a number: "2 كجم".
  String get label => switch (this) {
    ProductUnit.piece => 'حبة',
    ProductUnit.kg => 'كجم',
    ProductUnit.gram => 'جم',
    ProductUnit.litre => 'لتر',
    ProductUnit.ml => 'مل',
    ProductUnit.pack => 'عبوة',
    ProductUnit.box => 'كرتون',
  };
}

extension AddressLabelText on AddressLabel {
  String get label => switch (this) {
    AddressLabel.home => 'المنزل',
    AddressLabel.work => 'العمل',
    AddressLabel.other => 'أخرى',
  };

  IconData get icon => switch (this) {
    AddressLabel.home => Icons.home_outlined,
    AddressLabel.work => Icons.work_outline_rounded,
    AddressLabel.other => Icons.place_outlined,
  };
}

extension CartLineIssueLabel on CartLineIssue {
  /// Three distinct sentences, not one. Telling a customer "غير متوفر" about a
  /// product the branch has simply stopped selling sends them back tomorrow to
  /// check.
  String get label => switch (this) {
    CartLineIssue.unavailable => 'لم يعد متاحاً في هذا الفرع',
    CartLineIssue.outOfStock => 'نفدت الكمية',
    CartLineIssue.insufficientStock => 'الكمية المتوفرة أقل من المطلوب',
  };
}

extension QuoteBlockerLabel on QuoteBlocker {
  String get label => switch (this) {
    QuoteBlocker.cartEmpty => 'السلة فارغة',
    QuoteBlocker.itemIssues => 'بعض المنتجات في سلتك لم تعد متاحة',
    QuoteBlocker.belowMinimum => 'إجمالي الطلب أقل من الحد الأدنى للفرع',
    QuoteBlocker.branchClosed => 'الفرع مغلق حالياً',
    QuoteBlocker.outOfCoverage => 'العنوان خارج نطاق التوصيل لهذا الفرع',
    QuoteBlocker.addressRequired => 'اختر عنوان التوصيل',
  };
}
