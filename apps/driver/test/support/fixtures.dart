/// Wire-shaped fixtures.
///
/// Deliberately plain maps rather than constructed objects: these tests exist to
/// catch the day the server's `OrderDto` and this app's parser stop agreeing,
/// and a fixture built out of the app's own classes could not notice.
library;

Map<String, Object?> orderItemJson({
  String id = 'item_1',
  String name = 'حليب طازج ١ لتر',
  int unitPrice = 650,
  int quantity = 2,
}) => <String, Object?>{
  'id': id,
  'productId': 'prod_1',
  'productNameAr': name,
  'productNameEn': 'Fresh milk 1L',
  'productImageUrl': null,
  'sku': 'SKU-1',
  'unitPrice': unitPrice,
  'quantity': quantity,
  'lineTotal': unitPrice * quantity,
};

Map<String, Object?> addressJson() => <String, Object?>{
  'recipientName': 'سارة الدوسري',
  'recipientPhone': '+966512345678',
  'city': 'الرياض',
  'district': 'حي العليا',
  'street': 'شارع الملك فهد',
  'buildingNo': '12',
  'apartmentNo': '3',
  'notes': 'الدور الثاني',
  'latitude': 24.7136,
  'longitude': 46.6753,
};

Map<String, Object?> orderJson({
  String id = 'ord_1',
  String status = 'courier_assigned',
  String paymentStatus = 'pending',
  String paymentMethod = 'cod',
  String fulfillmentType = 'delivery',
  int total = 1300,
  List<Map<String, Object?>>? items,
  Map<String, Object?>? deliveryAddress = const <String, Object?>{},
  String? notes,
  String? cancellationReason,
}) => <String, Object?>{
  'id': id,
  'orderNumber': 'JM-250001',
  'status': status,
  'paymentStatus': paymentStatus,
  'paymentMethod': paymentMethod,
  'fulfillmentType': fulfillmentType,
  'branchId': 'branch_riyadh',
  'customerId': 'cust_1',
  'items': items ?? <Map<String, Object?>>[orderItemJson()],
  'totals': <String, Object?>{
    'subtotal': 1300,
    'discount': 0,
    'taxableAmount': 1300,
    'vatAmount': 195,
    'deliveryFee': 0,
    'total': total,
    'vatBasisPoints': 1500,
    'pricesIncludeVat': true,
  },
  'couponCode': null,
  'notes': notes,
  'deliveryAddress': identical(deliveryAddress, const <String, Object?>{})
      ? addressJson()
      : deliveryAddress,
  'placedAt': '2026-03-14T09:30:00.000Z',
  'estimatedReadyAt': null,
  'deliveredAt': null,
  'cancelledAt': null,
  'cancellationReason': cancellationReason,
};

Map<String, Object?> driverProfileJson({
  String availability = 'online',
  bool isActive = true,
}) => <String, Object?>{
  'id': 'courier_1',
  'branchId': 'branch_riyadh',
  'branchName': 'فرع العليا',
  'name': 'فهد العتيبي',
  'phone': '+966512345678',
  'vehicleType': 'motorcycle',
  'plateNumber': 'ABC 1234',
  'isActive': isActive,
  'availability': availability,
  'availabilityChangedAt': '2026-03-14T06:00:00.000Z',
  'lastActiveAt': '2026-03-14T09:25:00.000Z',
  'createdAt': '2026-01-01T00:00:00.000Z',
  'updatedAt': '2026-03-14T09:25:00.000Z',
};

Map<String, Object?> pageJson(
  List<Map<String, Object?>> items, {
  int page = 1,
  int totalPages = 1,
}) => <String, Object?>{
  'items': items,
  'page': page,
  'limit': 20,
  'total': items.length * totalPages,
  'totalPages': totalPages,
  'hasNext': page < totalPages,
};
