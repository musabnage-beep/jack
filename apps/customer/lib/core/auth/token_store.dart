import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Where the session lives between launches.
///
/// The refresh token is a long-lived credential: whoever holds it can mint
/// access tokens until it is revoked. It therefore goes to the Keychain on iOS
/// and EncryptedSharedPreferences on Android, not to `shared_preferences`,
/// which is a world-readable plist / XML file on a rooted or jailbroken device.
///
/// The access token is kept beside it rather than only in memory so that a cold
/// start can render the first screen without a round trip. It is short-lived and
/// the server verifies it in full on every request regardless.
class TokenStore {
  TokenStore({FlutterSecureStorage? storage})
    : _storage =
          storage ??
          const FlutterSecureStorage(
            aOptions: AndroidOptions(encryptedSharedPreferences: true),
            iOptions: IOSOptions(
              accessibility: KeychainAccessibility.first_unlock,
            ),
          );

  static const String _key = 'jm_customer_session';

  final FlutterSecureStorage _storage;

  Future<StoredSession?> read() async {
    final String? raw = await _storage.read(key: _key);
    if (raw == null) return null;
    try {
      final Object? decoded = jsonDecode(raw);
      if (decoded is! Map<String, Object?>) return null;
      return StoredSession.fromJson(decoded);
    } on FormatException {
      // A session we cannot parse is a session we do not have. Clearing beats
      // crashing the launch path forever on one bad write.
      await _storage.delete(key: _key);
      return null;
    }
  }

  Future<void> write(StoredSession session) =>
      _storage.write(key: _key, value: jsonEncode(session.toJson()));

  Future<void> clear() => _storage.delete(key: _key);
}

class StoredSession {
  const StoredSession({
    required this.accessToken,
    required this.refreshToken,
    required this.expiresAt,
  });

  factory StoredSession.fromJson(Map<String, Object?> json) => StoredSession(
    accessToken: json['accessToken']! as String,
    refreshToken: json['refreshToken']! as String,
    expiresAt: DateTime.parse(json['expiresAt']! as String),
  );

  /// [expiresIn] is the server's seconds-to-live for the access token.
  factory StoredSession.issued({
    required String accessToken,
    required String refreshToken,
    required int expiresIn,
  }) => StoredSession(
    accessToken: accessToken,
    refreshToken: refreshToken,
    expiresAt: DateTime.now().toUtc().add(Duration(seconds: expiresIn)),
  );

  final String accessToken;
  final String refreshToken;
  final DateTime expiresAt;

  /// Treated as spent slightly early, so a token that would expire mid-flight is
  /// rotated before the request rather than after a wasted 401.
  bool get isExpired => DateTime.now().toUtc().isAfter(
    expiresAt.subtract(const Duration(seconds: 30)),
  );

  Map<String, Object?> toJson() => <String, Object?>{
    'accessToken': accessToken,
    'refreshToken': refreshToken,
    'expiresAt': expiresAt.toUtc().toIso8601String(),
  };
}
