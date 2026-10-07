/// The canonical enums, mirrored from `@jack/contracts/enums.ts`.
///
/// That file says it out loud: "These names are mirrored exactly in the Prisma
/// schema and in the Flutter client, so a rename here is a breaking change
/// everywhere." The wire values are the strings; the Dart enum is a convenience
/// on top, and every parse falls back rather than throwing, because a server
/// that adds a status must not crash an app that has not shipped yet.
///
/// Note what is missing: there is no `driver` role here, and no order status
/// named after one. Drivers exist - they have their own app - but a customer
/// never acts as one and this app has no screen that would need the value, so
/// mirroring the role would be carrying a concept for the sake of symmetry.
///
/// The statuses are the full lifecycle, and they describe *the order* rather
/// than who moved it: `picked_up` means the goods left the branch, whether a
/// driver reported it from the road or an employee recorded it at the counter.
/// That is why this app needs no driver vocabulary to follow a delivery - it
/// only ever watches an order move.
library;

enum OrderStatus {
  pending('pending'),
  confirmed('confirmed'),
  preparing('preparing'),
  ready('ready'),
  deliveryRequested('delivery_requested'),
  courierAssigned('courier_assigned'),
  driverAccepted('driver_accepted'),
  driverAtStore('driver_at_store'),
  pickedUp('picked_up'),
  outForDelivery('out_for_delivery'),
  arrived('arrived'),
  delivered('delivered'),
  cancelled('cancelled'),
  deliveryFailed('delivery_failed');

  const OrderStatus(this.wire);

  final String wire;

  static OrderStatus parse(String value) => OrderStatus.values.firstWhere(
    (OrderStatus status) => status.wire == value,
    orElse: () => OrderStatus.pending,
  );

  /// Stock has been consumed and the order is finished either way.
  bool get isTerminal =>
      this == OrderStatus.delivered || this == OrderStatus.cancelled;

  /// `delivery_failed` is *not* open-ended failure: an employee can retry
  /// delivery, so the order is still live and still worth watching.
  bool get isOpen => !isTerminal;

  /// Whether the driver's position may be watched. Mirrors `TRACKING_STATUSES`.
  ///
  /// A whitelist of two, never "not terminal". The difference is the whole
  /// privacy guarantee: `delivery_failed` is not terminal and can be retried,
  /// and an order that is only `picked_up` has a driver walking around a
  /// stockroom. Neither is somebody a customer is entitled to follow.
  bool get isTracked =>
      this == OrderStatus.outForDelivery || this == OrderStatus.arrived;

  /// Which milestone of [customerTrackingSteps] this status has reached, or -1
  /// for an order that has left the track. Mirrors `customerStepIndex`.
  ///
  /// Several statuses share a milestone, and that is the design rather than an
  /// economy. Whether a driver has been found, has agreed to carry the order,
  /// or is holding it at the counter are the branch's concerns; the customer is
  /// waiting for one thing, which is for it to leave. Collapsing them also
  /// keeps the stepper monotonic: a driver declining sends the order back to
  /// `delivery_requested`, and a customer should not watch their order appear
  /// to lose progress because dispatch changed its mind.
  int get customerStep => switch (this) {
    OrderStatus.pending => 0,
    OrderStatus.confirmed => 1,
    OrderStatus.preparing => 2,
    OrderStatus.ready ||
    OrderStatus.deliveryRequested ||
    OrderStatus.courierAssigned ||
    OrderStatus.driverAccepted ||
    OrderStatus.driverAtStore ||
    OrderStatus.pickedUp => 3,
    // A driver at the door is still out for delivery as far as the stepper is
    // concerned: the milestone being waited for is the handover, not the
    // doorbell.
    OrderStatus.outForDelivery || OrderStatus.arrived => 4,
    OrderStatus.delivered => 5,
    OrderStatus.cancelled || OrderStatus.deliveryFailed => -1,
  };
}

/// The milestones the customer's tracking stepper draws, in order. Mirrors
/// `CUSTOMER_TRACKING_STEPS`, and is indexed by [OrderStatus.customerStep].
const List<OrderStatus> customerTrackingSteps = <OrderStatus>[
  OrderStatus.pending,
  OrderStatus.confirmed,
  OrderStatus.preparing,
  OrderStatus.ready,
  OrderStatus.outForDelivery,
  OrderStatus.delivered,
];

enum PaymentStatus {
  pending('pending'),
  authorized('authorized'),
  paid('paid'),
  failed('failed'),
  refunded('refunded'),
  partiallyRefunded('partially_refunded');

  const PaymentStatus(this.wire);

  final String wire;

  static PaymentStatus parse(String value) => PaymentStatus.values.firstWhere(
    (PaymentStatus status) => status.wire == value,
    orElse: () => PaymentStatus.pending,
  );
}

/// There is no `mada`: mada runs on the card rail, and the customer picks
/// "card". Adding a separate button would imply a separate settlement path.
enum PaymentMethod {
  card('card'),
  applePay('apple_pay'),
  stcPay('stc_pay'),
  wallet('wallet'),
  cod('cod');

  const PaymentMethod(this.wire);

  final String wire;

  static PaymentMethod parse(String value) => PaymentMethod.values.firstWhere(
    (PaymentMethod method) => method.wire == value,
    orElse: () => PaymentMethod.cod,
  );

  /// Cash is settled by the employee at the door, at the `delivered`
  /// transition - there is no intent to create and no provider to redirect to.
  bool get isOffline => this == PaymentMethod.cod;
}

enum FulfillmentType {
  delivery('delivery'),
  pickup('pickup');

  const FulfillmentType(this.wire);

  final String wire;

  static FulfillmentType parse(String value) =>
      FulfillmentType.values.firstWhere(
        (FulfillmentType type) => type.wire == value,
        orElse: () => FulfillmentType.delivery,
      );
}

enum ProductUnit {
  piece('piece'),
  kg('kg'),
  gram('gram'),
  litre('litre'),
  ml('ml'),
  pack('pack'),
  box('box');

  const ProductUnit(this.wire);

  final String wire;

  static ProductUnit parse(String value) => ProductUnit.values.firstWhere(
    (ProductUnit unit) => unit.wire == value,
    orElse: () => ProductUnit.piece,
  );
}

enum AddressLabel {
  home('home'),
  work('work'),
  other('other');

  const AddressLabel(this.wire);

  final String wire;

  static AddressLabel parse(String value) => AddressLabel.values.firstWhere(
    (AddressLabel label) => label.wire == value,
    orElse: () => AddressLabel.other,
  );
}

enum DiscountType {
  percentage('percentage'),
  fixed('fixed');

  const DiscountType(this.wire);

  final String wire;

  static DiscountType parse(String value) => DiscountType.values.firstWhere(
    (DiscountType type) => type.wire == value,
    orElse: () => DiscountType.fixed,
  );
}

/// Why a cart line cannot be bought.
///
/// Three distinct states, not one: `outOfStock` is used only when an empty
/// shelf is the *sole* reason, so the customer is never told "out of stock"
/// about something the branch has simply stopped selling.
enum CartLineIssue {
  unavailable('unavailable'),
  outOfStock('out_of_stock'),
  insufficientStock('insufficient_stock');

  const CartLineIssue(this.wire);

  final String wire;

  static CartLineIssue? parse(String? value) {
    if (value == null) return null;
    for (final CartLineIssue issue in CartLineIssue.values) {
      if (issue.wire == value) return issue;
    }
    return null;
  }
}

/// Machine-readable reasons `canCheckout` is false, in the order to show them.
enum QuoteBlocker {
  cartEmpty('cart_empty'),
  itemIssues('item_issues'),
  belowMinimum('below_minimum'),
  branchClosed('branch_closed'),
  outOfCoverage('out_of_coverage'),
  addressRequired('address_required');

  const QuoteBlocker(this.wire);

  final String wire;

  static QuoteBlocker? parse(String value) {
    for (final QuoteBlocker blocker in QuoteBlocker.values) {
      if (blocker.wire == value) return blocker;
    }
    return null;
  }
}

enum AppLocale {
  ar('ar'),
  en('en');

  const AppLocale(this.wire);

  final String wire;

  static AppLocale parse(String? value) =>
      value == 'en' ? AppLocale.en : AppLocale.ar;
}
