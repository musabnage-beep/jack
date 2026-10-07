import 'enums.dart';
import 'json.dart';

/// The signed-in person.
///
/// [phone] is nullable in the contract because the shape is shared with staff
/// accounts, which sign in by email. For a customer it is always set: a customer
/// exists precisely because someone proved they hold a phone.
class Customer {
  const Customer({
    required this.id,
    required this.role,
    required this.status,
    required this.fullName,
    required this.phone,
    required this.email,
    required this.locale,
    required this.phoneVerifiedAt,
  });

  factory Customer.fromJson(Map<String, Object?> json) => Customer(
    id: json.str('id'),
    role: json.str('role'),
    status: json.str('status'),
    fullName: json.strOrNull('fullName') ?? '',
    phone: json.strOrNull('phone'),
    email: json.strOrNull('email'),
    locale: AppLocale.parse(json.strOrNull('locale')),
    phoneVerifiedAt: json.dateTimeOrNull('phoneVerifiedAt'),
  );

  final String id;
  final String role;
  final String status;
  final String fullName;
  final String? phone;
  final String? email;
  final AppLocale locale;
  final DateTime? phoneVerifiedAt;

  bool get isSuspended => status == 'suspended';

  /// A brand-new account has verified a phone but not yet said who it belongs
  /// to. The app asks for a name once, at that point, rather than shipping
  /// orders addressed to nobody.
  bool get needsProfile => fullName.trim().isEmpty;

  /// The first name, for a greeting. Falls back to the whole string.
  String get firstName {
    final String trimmed = fullName.trim();
    if (trimmed.isEmpty) return '';
    return trimmed.split(RegExp(r'\s+')).first;
  }
}

/// The tokens a sign-in produced, before they are persisted.
class IssuedTokens {
  const IssuedTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.expiresIn,
  });

  factory IssuedTokens.fromJson(Map<String, Object?> json) => IssuedTokens(
    accessToken: json.str('accessToken'),
    // Present because this client sends `x-client: mobile`. A browser is
    // given an httpOnly cookie instead and would find null here.
    refreshToken: json.strOrNull('refreshToken'),
    expiresIn: json.integerOr('expiresIn', 900),
  );

  final String accessToken;
  final String? refreshToken;
  final int expiresIn;
}
