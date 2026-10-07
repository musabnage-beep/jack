import '../core/api/api_client.dart';
import '../models/address.dart';
import '../models/common.dart';
import '../models/enums.dart';
import '../models/json.dart';

class AddressRepository {
  const AddressRepository(this._api);

  final ApiClient _api;

  Future<List<Address>> list() async =>
      asList(await _api.get('/addresses'), Address.fromJson);

  Future<Address> create(AddressDraft draft) async => Address.fromJson(
    asObject(await _api.post('/addresses', body: draft.toJson())),
  );

  Future<Address> update(String id, AddressDraft draft) async =>
      Address.fromJson(
        asObject(await _api.patch('/addresses/$id', body: draft.toJson())),
      );

  Future<Address> setDefault(String id) async =>
      Address.fromJson(asObject(await _api.put('/addresses/$id/default')));

  Future<void> remove(String id) async {
    await _api.delete('/addresses/$id');
  }
}

/// What the form collects, in the shape the API expects.
///
/// Coordinates are required, not optional: coverage is decided by distance from
/// the branch, so an address with no pin could never be checked against a
/// delivery radius and would be refused at the last step instead of this one.
class AddressDraft {
  const AddressDraft({
    required this.label,
    required this.recipientName,
    required this.recipientPhone,
    required this.city,
    required this.district,
    required this.street,
    required this.coordinates,
    this.buildingNo,
    this.apartmentNo,
    this.additionalNumber,
    this.postalCode,
    this.notes,
    this.isDefault = false,
  });

  factory AddressDraft.from(Address address) => AddressDraft(
    label: address.label,
    recipientName: address.recipientName,
    recipientPhone: address.recipientPhone,
    city: address.city,
    district: address.district,
    street: address.street,
    coordinates: Coordinates(
      latitude: address.latitude,
      longitude: address.longitude,
    ),
    buildingNo: address.buildingNo,
    apartmentNo: address.apartmentNo,
    additionalNumber: address.additionalNumber,
    postalCode: address.postalCode,
    notes: address.notes,
    isDefault: address.isDefault,
  );

  final AddressLabel label;
  final String recipientName;
  final String recipientPhone;
  final String city;
  final String district;
  final String street;
  final Coordinates coordinates;
  final String? buildingNo;
  final String? apartmentNo;
  final String? additionalNumber;
  final String? postalCode;
  final String? notes;
  final bool isDefault;

  Map<String, Object?> toJson() => <String, Object?>{
    'label': label.wire,
    'recipientName': recipientName,
    'recipientPhone': recipientPhone,
    'city': city,
    'district': district,
    'street': street,
    'coordinates': coordinates.toJson(),
    // An empty optional box means "no value", which is null on the wire.
    // Sending "" would store an empty string and print a blank line on the
    // delivery label.
    'buildingNo': _orNull(buildingNo),
    'apartmentNo': _orNull(apartmentNo),
    'additionalNumber': _orNull(additionalNumber),
    'postalCode': _orNull(postalCode),
    'notes': _orNull(notes),
    'isDefault': isDefault,
  };

  static String? _orNull(String? value) {
    if (value == null) return null;
    final String trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }
}
