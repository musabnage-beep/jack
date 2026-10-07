import 'package:shared_preferences/shared_preferences.dart';

import '../models/enums.dart';

/// Choices that survive a restart but are not credentials.
///
/// Kept apart from `TokenStore`, which uses the Keychain /
/// EncryptedSharedPreferences. Putting the selected branch id behind the secure
/// store would pay a disk-encryption round trip on every cold start to protect
/// a value that is on every product screen anyway; putting the refresh token in
/// here would leave a long-lived credential in a plain XML file.
class Preferences {
  const Preferences(this._prefs);

  static const String _branchKey = 'jm.branchId';
  static const String _localeKey = 'jm.locale';
  static const String _onboardedKey = 'jm.onboarded';

  final SharedPreferences _prefs;

  static Future<Preferences> open() async =>
      Preferences(await SharedPreferences.getInstance());

  String? get branchId => _prefs.getString(_branchKey);

  Future<void> setBranchId(String? id) async {
    if (id == null) {
      await _prefs.remove(_branchKey);
      return;
    }
    await _prefs.setString(_branchKey, id);
  }

  AppLocale get locale => AppLocale.parse(_prefs.getString(_localeKey));

  Future<void> setLocale(AppLocale locale) async =>
      _prefs.setString(_localeKey, locale.wire);

  /// Whether the location step has been answered once, either way. A customer
  /// who declined the permission should not be asked again on every launch.
  bool get hasOnboarded => _prefs.getBool(_onboardedKey) ?? false;

  Future<void> setOnboarded() async => _prefs.setBool(_onboardedKey, true);
}
