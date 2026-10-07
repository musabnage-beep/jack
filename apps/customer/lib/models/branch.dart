import 'common.dart';
import 'json.dart';

/// A store the customer can order from.
///
/// Everything monetary is halalas and everything spatial is metres, exactly as
/// the API sends it. `isOpenNow` is *not* derived here from [hours]: the server
/// evaluates it against Asia/Riyadh, and a device whose clock or timezone is
/// wrong - which is common, and is the customer's phone, not their fault - would
/// otherwise be told the shop is shut when it is open.
class Branch {
  const Branch({
    required this.id,
    required this.code,
    required this.name,
    required this.address,
    required this.city,
    required this.phone,
    required this.coordinates,
    required this.deliveryFee,
    required this.freeDeliveryThreshold,
    required this.minimumOrderAmount,
    required this.preparationMinutes,
    required this.deliveryRadiusMeters,
    required this.isActive,
    this.distanceMeters,
    this.withinCoverage,
    this.hours = const <BranchHours>[],
    this.isOpenNow,
  });

  factory Branch.fromJson(Map<String, Object?> json) => Branch(
    id: json.str('id'),
    code: json.str('code'),
    name: LocalizedText.fromJson(json.obj('name')),
    address: LocalizedText.fromJson(json.obj('address')),
    city: LocalizedText.fromJson(json.obj('city')),
    phone: json.str('phone'),
    coordinates: Coordinates.fromJson(json.obj('coordinates')),
    deliveryFee: json.integer('deliveryFee'),
    freeDeliveryThreshold: json.integerOrNull('freeDeliveryThreshold'),
    minimumOrderAmount: json.integer('minimumOrderAmount'),
    preparationMinutes: json.integerOr('preparationMinutes', 0),
    deliveryRadiusMeters: json.integerOr('deliveryRadiusMeters', 0),
    isActive: json.boolean('isActive', fallback: true),
    // Present only on the nearest-branch endpoint.
    distanceMeters: json.integerOrNull('distanceMeters'),
    withinCoverage: json['withinCoverage'] is bool
        ? json['withinCoverage']! as bool
        : null,
    // Present only on the detail endpoint.
    hours: json.list<BranchHours>('hours', BranchHours.fromJson),
    isOpenNow: json['isOpenNow'] is bool ? json['isOpenNow']! as bool : null,
  );

  final String id;
  final String code;
  final LocalizedText name;
  final LocalizedText address;
  final LocalizedText city;
  final String phone;
  final Coordinates coordinates;

  /// Halalas.
  final int deliveryFee;

  /// Halalas. Null means delivery is never free at this branch.
  final int? freeDeliveryThreshold;

  /// Halalas. A basket below this cannot check out.
  final int minimumOrderAmount;

  final int preparationMinutes;
  final int deliveryRadiusMeters;
  final bool isActive;

  /// Straight-line distance, only from `GET /branches/nearest`.
  final int? distanceMeters;

  /// Whether the point asked about falls inside the radius. Only from
  /// `/branches/nearest`.
  final bool? withinCoverage;

  /// Only from `GET /branches/:id`.
  final List<BranchHours> hours;

  /// Server-evaluated against Asia/Riyadh. Null when this came from a list
  /// endpoint that does not compute it - null is "not asked", not "closed".
  final bool? isOpenNow;

  bool get deliversFreeEver => freeDeliveryThreshold != null;

  /// What the customer still has to add before delivery stops being charged.
  /// Null when this branch never gives free delivery, or the basket already
  /// qualifies.
  int? remainingForFreeDelivery(int subtotal) {
    final int? threshold = freeDeliveryThreshold;
    if (threshold == null || subtotal >= threshold) return null;
    return threshold - subtotal;
  }
}

class BranchHours {
  const BranchHours({
    required this.dayOfWeek,
    required this.opensAt,
    required this.closesAt,
    required this.isClosed,
  });

  factory BranchHours.fromJson(Map<String, Object?> json) => BranchHours(
    dayOfWeek: json.integer('dayOfWeek'),
    opensAt: json.str('opensAt'),
    closesAt: json.str('closesAt'),
    isClosed: json.boolean('isClosed'),
  );

  /// 0 = Sunday .. 6 = Saturday, matching the API rather than Dart's
  /// `DateTime.weekday`, which is 1 = Monday .. 7 = Sunday.
  final int dayOfWeek;

  /// "HH:mm" in Asia/Riyadh.
  final String opensAt;
  final String closesAt;
  final bool isClosed;
}
