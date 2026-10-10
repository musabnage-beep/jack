import 'dart:io';

import '../core/api/api_client.dart';

/// Telling the server where this handset is, and telling it to stop.
///
/// Two calls and no reads. The app does not fetch a notification history,
/// because the things a driver is notified about are all things they can also
/// see: an assignment is in الطلبات, a cancellation removes the card, a
/// settlement is in المستحقات, an answered report is on the order screen. A
/// separate inbox would be a second copy of all of it, stale the moment anything
/// changed, and a driver reading an order out of an inbox is a driver acting on
/// a snapshot.
///
/// Neither method names a driver. Which account this handset belongs to comes
/// from the session, so "register a device for somebody else" is not a request
/// this app can phrase - and the server upserts on the token rather than on the
/// pair, so a shared branch tablet that two drivers sign into in turn is owned
/// by whoever signed in last rather than by both at once.
class NotificationsRepository {
  const NotificationsRepository(this._api);

  final ApiClient _api;

  /// The handset's current address.
  ///
  /// Safe to call repeatedly - it is an upsert on the server, so the cold start
  /// that registers and the token refresh that registers again five minutes
  /// later leave one row either way. Which is what makes it reasonable to call
  /// this on every sign-in rather than tracking whether it was needed.
  Future<void> register({required String token}) => _api.post(
    '/notifications/devices',
    body: <String, Object?>{
      'token': token,
      'platform': _platform,
      'locale': 'ar',
    },
  );

  /// Retire this handset.
  ///
  /// Called before the session is torn down, never after: this is an
  /// authenticated route, and a driver who has already signed out has no
  /// credential to prove the token was theirs to retire.
  Future<void> unregister({required String token}) => _api.delete(
    '/notifications/devices',
    body: <String, Object?>{'token': token},
  );

  /// Android or iOS. Never `web` - this app does not run there, and guessing a
  /// platform would put the wrong one in the row that decides how a payload is
  /// shaped.
  static String get _platform => Platform.isIOS ? 'ios' : 'android';
}
