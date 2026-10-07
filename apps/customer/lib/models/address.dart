import 'enums.dart';
import 'json.dart';

/// A place the customer has saved to deliver to.
///
/// The coordinates are not decoration: coverage is decided by straight-line
/// distance from the branch, so an address whose pin is in the wrong place will
/// be refused at checkout however correct its street line reads.
class Address {
  const Address({
    required this.id,
    required this.label,
    required this.recipientName,
    required this.recipientPhone,
    required this.city,
    required this.district,
    required this.street,
    required this.buildingNo,
    required this.apartmentNo,
    required this.additionalNumber,
    required this.postalCode,
    required this.notes,
    required this.latitude,
    required this.longitude,
    required this.isDefault,
    required this.createdAt,
  });

  factory Address.fromJson(Map<String, Object?> json) => Address(
    id: json.str('id'),
    label: AddressLabel.parse(json.str('label')),
    recipientName: json.str('recipientName'),
    recipientPhone: json.str('recipientPhone'),
    city: json.str('city'),
    district: json.str('district'),
    street: json.str('street'),
    buildingNo: json.strOrNull('buildingNo'),
    apartmentNo: json.strOrNull('apartmentNo'),
    additionalNumber: json.strOrNull('additionalNumber'),
    postalCode: json.strOrNull('postalCode'),
    notes: json.strOrNull('notes'),
    latitude: json.decimal('latitude'),
    longitude: json.decimal('longitude'),
    isDefault: json.boolean('isDefault'),
    createdAt: json.dateTime('createdAt'),
  );

  final String id;
  final AddressLabel label;
  final String recipientName;
  final String recipientPhone;
  final String city;
  final String district;
  final String street;
  final String? buildingNo;
  final String? apartmentNo;

  /// The Saudi National Address short code.
  final String? additionalNumber;
  final String? postalCode;
  final String? notes;
  final double latitude;
  final double longitude;
  final bool isDefault;
  final DateTime createdAt;

  /// One line for a list row: street, then building, then district and city.
  String get summary {
    final List<String> parts = <String>[
      street,
      if (buildingNo != null && buildingNo!.isNotEmpty) 'مبنى $buildingNo',
      if (apartmentNo != null && apartmentNo!.isNotEmpty) 'شقة $apartmentNo',
      district,
      city,
    ];
    return parts.where((String part) => part.isNotEmpty).join('، ');
  }
}

/// The address as it was at the moment of checkout.
///
/// A separate type from [Address] on purpose. Editing a saved address must not
/// rewrite the history of an order that was already delivered there, so the
/// order carries a frozen copy with no id and no link back.
class AddressSnapshot {
  const AddressSnapshot({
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

  factory AddressSnapshot.fromJson(Map<String, Object?> json) =>
      AddressSnapshot(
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

  String get summary {
    final List<String> parts = <String>[
      street,
      if (buildingNo != null && buildingNo!.isNotEmpty) 'مبنى $buildingNo',
      if (apartmentNo != null && apartmentNo!.isNotEmpty) 'شقة $apartmentNo',
      district,
      city,
    ];
    return parts.where((String part) => part.isNotEmpty).join('، ');
  }
}
