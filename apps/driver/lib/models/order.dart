import 'enums.dart';
import 'json.dart';

/// One line of an order, as it was at checkout.
///
/// The names and prices are snapshots. A product renamed since is still handed
/// over under the name the customer bought it as, which is what the person at
/// the door will be reading off their own phone.
class OrderItem {
  const OrderItem({
    required this.id,
    required this.productNameAr,
    required this.productImageUrl,
    required this.sku,
    required this.unitPrice,
    required this.quantity,
    required this.lineTotal,
  });

  factory OrderItem.fromJson(Map<String, Object?> json) => OrderItem(
    id: json.str('id'),
    productNameAr: json.str('productNameAr'),
    productImageUrl: json.strOrNull('productImageUrl'),
    sku: json.str('sku'),
    unitPrice: json.integer('unitPrice'),
    quantity: json.integer('quantity'),
    lineTotal: json.integer('lineTotal'),
  );

  final String id;
  final String productNameAr;
  final String? productImageUrl;
  final String sku;

  /// Halalas. Never a double.
  final int unitPrice;
  final int quantity;
  final int lineTotal;
}

/// Every figure the server computed. Nothing here is added up on the phone.
class OrderTotals {
  const OrderTotals({
    required this.subtotal,
    required this.discount,
    required this.vatAmount,
    required this.deliveryFee,
    required this.total,
  });

  factory OrderTotals.fromJson(Map<String, Object?> json) => OrderTotals(
    subtotal: json.integer('subtotal'),
    discount: json.integer('discount'),
    vatAmount: json.integer('vatAmount'),
    deliveryFee: json.integer('deliveryFee'),
    total: json.integer('total'),
  );

  final int subtotal;
  final int discount;
  final int vatAmount;
  final int deliveryFee;

  /// The amount to collect when the order is cash on delivery.
  final int total;
}

/// The address snapshot taken at checkout.
///
/// A snapshot rather than a link, because a customer editing their saved address
/// after placing an order must not silently redirect a driver who is already
/// halfway there.
class DeliveryAddress {
  const DeliveryAddress({
    required this.recipientName,
    required this.recipientPhone,
    required this.city,
    required this.district,
    required this.street,
    required this.buildingNo,
    required this.apartmentNo,
    required this.notes,
    required this.latitude,
    required this.longitude,
  });

  factory DeliveryAddress.fromJson(Map<String, Object?> json) =>
      DeliveryAddress(
        recipientName: json.str('recipientName'),
        recipientPhone: json.str('recipientPhone'),
        city: json.str('city'),
        district: json.str('district'),
        street: json.str('street'),
        buildingNo: json.strOrNull('buildingNo'),
        apartmentNo: json.strOrNull('apartmentNo'),
        notes: json.strOrNull('notes'),
        latitude: json.decimal('latitude'),
        longitude: json.decimal('longitude'),
      );

  final String recipientName;
  final String recipientPhone;
  final String city;
  final String district;
  final String street;
  final String? buildingNo;
  final String? apartmentNo;
  final String? notes;
  final double latitude;
  final double longitude;

  /// One line for a card, widest part last: "شارع الملك فهد، حي العليا، الرياض".
  String get oneLine => <String>[
    street,
    if (buildingNo != null) 'مبنى $buildingNo',
    if (apartmentNo != null) 'شقة $apartmentNo',
    district,
    city,
  ].join('، ');
}

/// An order, from the driver's side of it.
///
/// This parses the same `OrderDto` the customer app and both dashboards parse -
/// there is no driver-shaped order on the server and there is not one here.
/// The app simply ignores the fields it has no business showing.
class Order {
  const Order({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.paymentStatus,
    required this.paymentMethod,
    required this.fulfillmentType,
    required this.branchId,
    required this.items,
    required this.totals,
    required this.notes,
    required this.deliveryAddress,
    required this.placedAt,
    required this.deliveredAt,
    required this.cancelledAt,
    required this.cancellationReason,
  });

  factory Order.fromJson(Map<String, Object?> json) {
    final Map<String, Object?>? address = json.objOrNull('deliveryAddress');
    return Order(
      id: json.str('id'),
      orderNumber: json.str('orderNumber'),
      status: OrderStatus.parse(json.str('status')),
      paymentStatus: PaymentStatus.parse(json.str('paymentStatus')),
      paymentMethod: PaymentMethod.parse(json.str('paymentMethod')),
      fulfillmentType: FulfillmentType.parse(json.str('fulfillmentType')),
      branchId: json.str('branchId'),
      items: json.list('items', OrderItem.fromJson),
      totals: OrderTotals.fromJson(json.obj('totals')),
      notes: json.strOrNull('notes'),
      deliveryAddress: address == null
          ? null
          : DeliveryAddress.fromJson(address),
      placedAt: json.dateTime('placedAt'),
      deliveredAt: json.dateTimeOrNull('deliveredAt'),
      cancelledAt: json.dateTimeOrNull('cancelledAt'),
      cancellationReason: json.strOrNull('cancellationReason'),
    );
  }

  final String id;
  final String orderNumber;
  final OrderStatus status;
  final PaymentStatus paymentStatus;
  final PaymentMethod paymentMethod;
  final FulfillmentType fulfillmentType;
  final String branchId;
  final List<OrderItem> items;
  final OrderTotals totals;
  final String? notes;
  final DeliveryAddress? deliveryAddress;
  final DateTime placedAt;
  final DateTime? deliveredAt;
  final DateTime? cancelledAt;
  final String? cancellationReason;

  int get unitCount =>
      items.fold(0, (int sum, OrderItem item) => sum + item.quantity);

  /// Cash to collect at the door, or zero.
  ///
  /// `cod` alone is not enough: an order that was paid online and is merely
  /// flagged cash-on-delivery in some edge case must not have a driver asking
  /// for money twice. Both conditions have to hold.
  int get cashToCollect =>
      paymentMethod.collectsCash && paymentStatus != PaymentStatus.paid
      ? totals.total
      : 0;

  /// The next step this driver can report, or null when there is no single one.
  /// Used to label the one primary button on the order screen.
  ///
  /// Null while the order is only *offered*: that state has two answers, not a
  /// next step, and [awaitsAnswer] is what the screen reads instead. Null again
  /// once the order is closed and nothing is left to report.
  ///
  /// `out_for_delivery` offers arrival and nothing else, and the server now
  /// agrees rather than merely tolerating it. This used to be the app's manners
  /// and it is the rule: the code the customer reads out is minted by the arrival
  /// itself, so delivering straight off the road would be delivering before any
  /// code existed to be asked for.
  ///
  /// `arrived` offers delivery, and that step opens a keypad rather than firing
  /// the request - see `_DeliveryCodeDialog` on the order screen.
  DriverOrderAction? get nextAction => switch (status) {
    OrderStatus.driverAccepted => DriverOrderAction.markAtStore,
    OrderStatus.driverAtStore => DriverOrderAction.markPickedUp,
    OrderStatus.pickedUp => DriverOrderAction.markOutForDelivery,
    OrderStatus.outForDelivery => DriverOrderAction.markArrived,
    OrderStatus.arrived => DriverOrderAction.markDelivered,
    _ => null,
  };

  /// The order has been offered to this driver and not yet answered.
  bool get awaitsAnswer => status.awaitsAnswer;

  bool get canReportFailure =>
      DriverOrderAction.markDeliveryFailed.isAllowedFrom(status);

  /// The customer's number, but only while there is an errand that needs it.
  ///
  /// Null is the button not being drawn, and there are two ways to get one. The
  /// order may be finished - the server blanks the number outside the driver's
  /// leg, so a history tab cannot be scrolled into a contact list - or the order
  /// may simply have no number on it, which is what a pickup looks like.
  ///
  /// Read through the parsed address rather than from a separate field so that
  /// the server's rule and this one cannot drift: if the wire says empty, there
  /// is nothing here to call.
  String? get customerPhone {
    final String? phone = deliveryAddress?.recipientPhone;
    if (phone == null || phone.isEmpty) return null;
    return status.isDriverCarrying ? phone : null;
  }
}
