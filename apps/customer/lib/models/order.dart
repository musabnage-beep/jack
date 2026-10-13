import 'address.dart';
import 'enums.dart';
import 'json.dart';
import 'quote.dart';

/// A line of an order, frozen at checkout.
///
/// The name, image and price are snapshots, not links. A product that is
/// renamed, repriced or delisted tomorrow must not change what a customer sees
/// they bought today - a receipt that edits itself is not a receipt.
class OrderItem {
  const OrderItem({
    required this.id,
    required this.productId,
    required this.productNameAr,
    required this.productNameEn,
    required this.productImageUrl,
    required this.sku,
    required this.unitPrice,
    required this.quantity,
    required this.lineTotal,
  });

  factory OrderItem.fromJson(Map<String, Object?> json) => OrderItem(
    id: json.str('id'),
    productId: json.str('productId'),
    productNameAr: json.str('productNameAr'),
    productNameEn: json.strOrNull('productNameEn'),
    productImageUrl: json.strOrNull('productImageUrl'),
    sku: json.str('sku'),
    unitPrice: json.integer('unitPrice'),
    quantity: json.integer('quantity'),
    lineTotal: json.integer('lineTotal'),
  );

  final String id;
  final String productId;
  final String productNameAr;
  final String? productNameEn;
  final String? productImageUrl;
  final String sku;

  /// Halalas, as charged.
  final int unitPrice;
  final int quantity;
  final int lineTotal;

  String name(AppLocale locale) {
    if (locale == AppLocale.en) {
      final String? english = productNameEn;
      if (english != null && english.isNotEmpty) return english;
    }
    return productNameAr;
  }
}

class Order {
  const Order({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.paymentStatus,
    required this.paymentMethod,
    required this.fulfillmentType,
    required this.branchId,
    required this.customerId,
    required this.items,
    required this.totals,
    required this.couponCode,
    required this.notes,
    required this.deliveryAddress,
    required this.placedAt,
    required this.estimatedReadyAt,
    required this.deliveredAt,
    required this.cancelledAt,
    required this.cancellationReason,
    required this.deliveryCode,
  });

  factory Order.fromJson(Map<String, Object?> json) => Order(
    id: json.str('id'),
    orderNumber: json.str('orderNumber'),
    status: OrderStatus.parse(json.str('status')),
    paymentStatus: PaymentStatus.parse(json.str('paymentStatus')),
    paymentMethod: PaymentMethod.parse(json.str('paymentMethod')),
    fulfillmentType: FulfillmentType.parse(json.str('fulfillmentType')),
    branchId: json.str('branchId'),
    customerId: json.str('customerId'),
    items: json.list<OrderItem>('items', OrderItem.fromJson),
    totals: OrderTotals.fromJson(json.obj('totals')),
    couponCode: json.strOrNull('couponCode'),
    notes: json.strOrNull('notes'),
    // Null unless the snapshot is complete. A half-written address would
    // otherwise report latitude 0, which is a real place in the Gulf of
    // Guinea and would send a map somewhere absurd.
    deliveryAddress: json.objOrNull('deliveryAddress') == null
        ? null
        : AddressSnapshot.fromJson(json.obj('deliveryAddress')),
    placedAt: json.dateTime('placedAt'),
    estimatedReadyAt: json.dateTimeOrNull('estimatedReadyAt'),
    deliveredAt: json.dateTimeOrNull('deliveredAt'),
    cancelledAt: json.dateTimeOrNull('cancelledAt'),
    cancellationReason: json.strOrNull('cancellationReason'),
    deliveryCode: json.strOrNull('deliveryCode'),
  );

  final String id;
  final String orderNumber;
  final OrderStatus status;
  final PaymentStatus paymentStatus;
  final PaymentMethod paymentMethod;
  final FulfillmentType fulfillmentType;
  final String branchId;
  final String customerId;
  final List<OrderItem> items;
  final OrderTotals totals;
  final String? couponCode;
  final String? notes;
  final AddressSnapshot? deliveryAddress;
  final DateTime placedAt;
  final DateTime? estimatedReadyAt;
  final DateTime? deliveredAt;
  final DateTime? cancelledAt;
  final String? cancellationReason;

  /// The code to read out at the door, while there is somebody at it.
  ///
  /// Null almost always, and that is the normal state rather than an absence to
  /// work around: the server sends a value only while this customer's own driver
  /// is standing outside and the code has not expired. Every other response
  /// carries null by construction - including the list, which is why the orders
  /// list cannot show it even by accident.
  ///
  /// It is also never persisted on this handset. It arrives with a read, is drawn,
  /// and is gone when the screen is. A code cached to survive a cold start would
  /// outlive the visit it belongs to.
  final String? deliveryCode;

  int get unitCount =>
      items.fold(0, (int sum, OrderItem item) => sum + item.quantity);

  bool get isDelivery => fulfillmentType == FulfillmentType.delivery;

  /// Whether the order is still worth watching on the tracking screen.
  bool get isTrackable => !status.isTerminal;

  /// Whether there is money still to collect through the app.
  ///
  /// Cash is settled by the employee at the door, so a `cod` order is never
  /// "unpaid" in a way the customer can act on from here.
  bool get awaitsPayment =>
      !paymentMethod.isOffline &&
      (paymentStatus == PaymentStatus.pending ||
          paymentStatus == PaymentStatus.failed) &&
      !status.isTerminal;
}

/// One step in an order's life, for the tracking timeline.
class OrderStatusEvent {
  const OrderStatusEvent({
    required this.id,
    required this.orderId,
    required this.fromStatus,
    required this.toStatus,
    required this.actorRole,
    required this.note,
    required this.createdAt,
  });

  factory OrderStatusEvent.fromJson(Map<String, Object?> json) =>
      OrderStatusEvent(
        id: json.str('id'),
        orderId: json.str('orderId'),
        fromStatus: json.strOrNull('fromStatus') == null
            ? null
            : OrderStatus.parse(json.str('fromStatus')),
        toStatus: OrderStatus.parse(json.str('toStatus')),
        actorRole: json.str('actorRole'),
        note: json.strOrNull('note'),
        createdAt: json.dateTime('createdAt'),
      );

  final String id;
  final String orderId;

  /// Null on the very first event: an order is born by moving from nothing to
  /// `pending`, so a life with eight transitions has nine rows.
  final OrderStatus? fromStatus;

  final OrderStatus toStatus;
  final String actorRole;
  final String? note;
  final DateTime createdAt;
}
