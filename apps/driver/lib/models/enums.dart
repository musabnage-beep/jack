/// The server's enums, transcribed.
///
/// Every one of these parses with a fallback rather than throwing. A server that
/// gains a status the app has not shipped yet must not put a driver's phone into
/// a red screen halfway through a delivery - an unknown value renders as itself
/// and the rest of the order still reads.
library;

/// Mirrors `ORDER_STATUSES` in `@jack/contracts`.
enum OrderStatus {
  pending('pending', 'بانتظار التأكيد'),
  confirmed('confirmed', 'مؤكد'),
  preparing('preparing', 'قيد التحضير'),
  ready('ready', 'جاهز'),
  deliveryRequested('delivery_requested', 'بانتظار مندوب'),
  courierAssigned('courier_assigned', 'بانتظار ردّك'),
  driverAccepted('driver_accepted', 'قبلت الطلب'),
  driverAtStore('driver_at_store', 'في الفرع'),
  pickedUp('picked_up', 'تم الاستلام'),
  outForDelivery('out_for_delivery', 'في الطريق'),
  arrived('arrived', 'وصلت للعميل'),
  delivered('delivered', 'تم التسليم'),
  cancelled('cancelled', 'ملغي'),
  deliveryFailed('delivery_failed', 'تعذر التسليم');

  const OrderStatus(this.wire, this.label);

  final String wire;
  final String label;

  static OrderStatus parse(String value) => values.firstWhere(
    (OrderStatus status) => status.wire == value,
    orElse: () => OrderStatus.pending,
  );

  bool get isTerminal =>
      this == OrderStatus.delivered || this == OrderStatus.cancelled;

  /// The statuses in which the order is physically with, or waiting for, this
  /// driver. Everything else belongs to the branch.
  bool get isDriverCarrying =>
      this == OrderStatus.courierAssigned ||
      this == OrderStatus.driverAccepted ||
      this == OrderStatus.driverAtStore ||
      this == OrderStatus.pickedUp ||
      this == OrderStatus.outForDelivery ||
      this == OrderStatus.arrived;

  /// Offered, but not yet answered. The one state where the app's job is to ask
  /// a question rather than to report a step.
  bool get awaitsAnswer => this == OrderStatus.courierAssigned;
}

/// Mirrors `PAYMENT_STATUSES`.
enum PaymentStatus {
  pending('pending', 'غير مدفوع'),
  authorized('authorized', 'محجوز'),
  paid('paid', 'مدفوع'),
  failed('failed', 'فشل الدفع'),
  refunded('refunded', 'مسترد'),
  partiallyRefunded('partially_refunded', 'مسترد جزئياً');

  const PaymentStatus(this.wire, this.label);

  final String wire;
  final String label;

  static PaymentStatus parse(String value) => values.firstWhere(
    (PaymentStatus status) => status.wire == value,
    orElse: () => PaymentStatus.pending,
  );
}

/// Mirrors `PAYMENT_METHODS`.
enum PaymentMethod {
  card('card', 'بطاقة'),
  applePay('apple_pay', 'Apple Pay'),
  stcPay('stc_pay', 'STC Pay'),
  wallet('wallet', 'المحفظة'),
  cod('cod', 'الدفع عند الاستلام');

  const PaymentMethod(this.wire, this.label);

  final String wire;
  final String label;

  static PaymentMethod parse(String value) => values.firstWhere(
    (PaymentMethod method) => method.wire == value,
    orElse: () => PaymentMethod.card,
  );

  /// The single most consequential fact on a delivery screen. A driver who does
  /// not know to collect cash has handed the order over for nothing.
  bool get collectsCash => this == PaymentMethod.cod;
}

/// Mirrors `FULFILLMENT_TYPES`.
enum FulfillmentType {
  delivery('delivery', 'توصيل'),
  pickup('pickup', 'استلام من الفرع');

  const FulfillmentType(this.wire, this.label);

  final String wire;
  final String label;

  static FulfillmentType parse(String value) => values.firstWhere(
    (FulfillmentType type) => type.wire == value,
    orElse: () => FulfillmentType.delivery,
  );
}

/// Mirrors `DRIVER_AVAILABILITY`.
///
/// The app never constructs one of these to send. It only ever receives one, and
/// sends a [DriverShiftAction] instead.
enum DriverAvailability {
  offline('offline', 'خارج الدوام'),
  online('online', 'متاح'),
  busy('busy', 'مشغول بطلب');

  const DriverAvailability(this.wire, this.label);

  final String wire;
  final String label;

  static DriverAvailability parse(String value) => values.firstWhere(
    (DriverAvailability state) => state.wire == value,
    orElse: () => DriverAvailability.offline,
  );

  /// Mirrors `canReceiveAssignment` in `@jack/contracts`. Used only to word the
  /// home screen; the server decides who actually gets the next order.
  bool get canReceiveAssignment => this == DriverAvailability.online;

  bool get isOnShift => this != DriverAvailability.offline;
}

/// What the driver may ask for. Note that neither names a state.
enum DriverShiftAction {
  goOnline('go_online'),
  goOffline('go_offline');

  const DriverShiftAction(this.wire);

  final String wire;
}

enum VehicleType {
  motorcycle('motorcycle', 'دراجة نارية'),
  car('car', 'سيارة'),
  van('van', 'شاحنة صغيرة'),
  other('other', 'أخرى');

  const VehicleType(this.wire, this.label);

  final String wire;
  final String label;

  static VehicleType parse(String value) => values.firstWhere(
    (VehicleType type) => type.wire == value,
    orElse: () => VehicleType.other,
  );
}

/// Mirrors `DRIVER_ORDER_ACTIONS`.
///
/// Deliberately the narrow set. `cancel`, `accept` and `retry_delivery` are the
/// store's decisions and are absent from this enum, so a driver client cannot
/// even name them.
enum DriverOrderAction {
  acceptAssignment('accept_assignment', 'قبول الطلب'),
  declineAssignment('decline_assignment', 'رفض الطلب'),
  markAtStore('mark_at_store', 'وصلت للمتجر'),
  markPickedUp('mark_picked_up', 'تم استلام الطلب'),
  markOutForDelivery('mark_out_for_delivery', 'ابدأ التوصيل'),
  markArrived('mark_arrived', 'وصلت للعميل'),
  markDelivered('mark_delivered', 'تم التوصيل للعميل'),
  markDeliveryFailed('mark_delivery_failed', 'تعذر التسليم');

  const DriverOrderAction(this.wire, this.label);

  final String wire;
  final String label;

  /// Mirrors `ORDER_TRANSITIONS` for the driver's own rows.
  ///
  /// A copy of a server rule, for wording a button - never for deciding whether
  /// the step is legal. The server resolves the same table under a row lock and
  /// its answer is the only one that changes anything.
  ///
  /// Note that a driver may only pick up what they have already announced
  /// themselves at the counter for. The two shortcuts straight to `picked_up` -
  /// from `driver_accepted` and from `courier_assigned` - exist on the server
  /// for branch staff, covering a rider whose phone will not send and an
  /// external rider who has no app at all. Neither reaches this enum.
  bool isAllowedFrom(OrderStatus status) => switch (this) {
    DriverOrderAction.acceptAssignment || DriverOrderAction.declineAssignment =>
      status == OrderStatus.courierAssigned,
    DriverOrderAction.markAtStore => status == OrderStatus.driverAccepted,
    DriverOrderAction.markPickedUp => status == OrderStatus.driverAtStore,
    DriverOrderAction.markOutForDelivery => status == OrderStatus.pickedUp,
    DriverOrderAction.markArrived => status == OrderStatus.outForDelivery,
    DriverOrderAction.markDelivered =>
      status == OrderStatus.outForDelivery || status == OrderStatus.arrived,
    DriverOrderAction.markDeliveryFailed => status.isDriverCarrying,
  };

  /// Mirrors `requiresReason` on the shared transition table. Both of these take
  /// something away from somebody, who is owed an explanation.
  bool get requiresReason =>
      this == DriverOrderAction.declineAssignment ||
      this == DriverOrderAction.markDeliveryFailed;
}

/// Which list a driver is reading. `active` is the work in hand; `history` is
/// everything already closed out.
enum DriverOrderScope {
  active('active'),
  history('history');

  const DriverOrderScope(this.wire);

  final String wire;
}
