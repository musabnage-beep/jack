import 'enums.dart';
import 'json.dart';

/// A driver's own record, as the server reports it.
///
/// Mirrors `DriverProfileDto` in `@jack/contracts`. Note what is absent: no
/// `userId`, because the only account this app can read is its own; no branch
/// address, phone or settings beyond [branchId] and [branchName], because a
/// driver does not administer a branch.
///
/// [availability] is received, never sent. There is no `toJson` on this class
/// and that is the point - a shift change goes out as a [DriverShiftAction], so
/// there is no code path in the app capable of asserting a state.
class DriverProfile {
  const DriverProfile({
    required this.id,
    required this.branchId,
    required this.branchName,
    required this.name,
    required this.phone,
    required this.vehicleType,
    required this.plateNumber,
    required this.isActive,
    required this.availability,
    required this.availabilityChangedAt,
    required this.lastActiveAt,
  });

  factory DriverProfile.fromJson(Map<String, Object?> json) => DriverProfile(
    id: json.str('id'),
    branchId: json.str('branchId'),
    branchName: json.str('branchName'),
    name: json.str('name'),
    phone: json.str('phone'),
    vehicleType: VehicleType.parse(json.str('vehicleType')),
    plateNumber: json.strOrNull('plateNumber'),
    isActive: json.boolean('isActive'),
    availability: DriverAvailability.parse(json.str('availability')),
    availabilityChangedAt: json.dateTimeOrNull('availabilityChangedAt'),
    lastActiveAt: json.dateTimeOrNull('lastActiveAt'),
  );

  final String id;

  /// The one branch this driver works out of. Every order they can see belongs
  /// to it; the server enforces that and this field only lets the app say so.
  final String branchId;

  /// The branch's own name, for the collection line on an order. A driver reads
  /// a name off a shopfront, never a uuid.
  final String branchName;

  final String name;
  final String phone;
  final VehicleType vehicleType;
  final String? plateNumber;

  /// False once an administrator retires the account. A retired driver cannot
  /// work, and the app stops offering a shift button rather than letting the
  /// server refuse one press at a time.
  final bool isActive;

  final DriverAvailability availability;

  /// When the shift state last changed, so the app can show "online since".
  final DateTime? availabilityChangedAt;

  final DateTime? lastActiveAt;

  bool get canChangeShift => isActive;

  /// Going off shift is refused while carrying an order - `resolveShiftChange`
  /// in `@jack/contracts` says so, and the app greys the switch rather than
  /// letting a driver press it and read a 409.
  bool get canGoOffline => isActive && availability != DriverAvailability.busy;
}
