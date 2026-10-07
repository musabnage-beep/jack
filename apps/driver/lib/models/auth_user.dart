import 'json.dart';

/// The account behind the session.
///
/// Mirrors `AuthUser` in `@jack/contracts`. The driver app reads two things from
/// it and ignores the rest: whether [role] is `driver`, and whether [status] is
/// still `active`.
///
/// [role] is checked here even though the server checks it on every route,
/// because the failure mode differs. A customer who installs the driver app and
/// signs in with their own number would otherwise see a working shell that
/// answered 403 to every tab. Refusing at the door and saying why is the honest
/// version of the same refusal.
class AuthUser {
  const AuthUser({
    required this.id,
    required this.role,
    required this.status,
    required this.fullName,
    required this.phone,
  });

  factory AuthUser.fromJson(Map<String, Object?> json) => AuthUser(
    id: json.str('id'),
    role: json.str('role'),
    status: json.str('status'),
    fullName: json.str('fullName'),
    phone: json.strOrNull('phone'),
  );

  final String id;
  final String role;
  final String status;
  final String fullName;
  final String? phone;

  bool get isDriver => role == 'driver';
  bool get isActive => status == 'active';
}
