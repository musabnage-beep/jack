import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'push_message.dart';

/// The handset's push transport, reduced to what this app actually uses.
///
/// Four events, and the difference between three of them is the whole of the
/// brief's "app open / background / terminated":
///
/// * [foreground] - a message arrived while the driver is looking at the app.
///   The operating system does *not* draw a tray notification in this case, so
///   if the app does not show something itself, nothing happens at all.
/// * [opened] - the driver tapped a tray notification and the app was alive
///   behind it. The OS drew the notification; this is only the tap.
/// * [initialMessage] - the driver tapped a tray notification and the app was
///   not running. Same tap, but there was no stream to deliver it to at the
///   time, so it has to be asked for once at startup.
///
/// Nothing in the app subscribes to a *background* message handler, and that is
/// correct rather than missing. The server sends every push with a `notification`
/// block alongside `data` (see `FcmPushProvider`), which makes display the
/// operating system's job - it draws the notification whether the app is
/// backgrounded, terminated or uninstalled-from-memory, with no Dart running.
/// A background isolate would only be needed to *construct* a notification from
/// a data-only message, and a driver whose news depended on the app being
/// allowed to wake up would miss the news exactly on the aggressive battery
/// savers that Android OEMs ship by default.
abstract interface class PushMessages {
  /// Brings the transport up and asks for permission. False means this build or
  /// this handset has no push, which is a supported state and not an error.
  Future<bool> start();

  /// This handset's address. Null when permission was refused or the transport
  /// could not produce one.
  Future<String?> token();

  /// Fires when the transport rotates the token behind the app's back - on a
  /// reinstall, a restore from backup, or at Google's discretion. A driver whose
  /// app did not re-register here would stop receiving orders silently.
  Stream<String> get tokenRefreshes;

  Stream<PushMessage> get foreground;
  Stream<PushMessage> get opened;

  /// The tap that started the process, or null if something else did.
  Future<PushMessage?> initialMessage();

  /// Invalidates this handset's address at the transport.
  ///
  /// The only teardown that still works without a session, which is why sign-out
  /// leans on it: by the time the app knows the driver has gone, the credential
  /// needed to tell the server has already been cleared.
  Future<void> deleteToken();
}

/// Firebase Cloud Messaging.
class FirebasePushMessages implements PushMessages {
  bool _started = false;

  @override
  Future<bool> start() async {
    if (_started) return true;

    try {
      // Idempotent by design: `initializeApp` on an already-initialised default
      // app throws `duplicate-app`, which a hot restart would otherwise turn
      // into a dead push layer for the rest of the session.
      if (Firebase.apps.isEmpty) await Firebase.initializeApp();
    } on Object catch (error) {
      // No `google-services.json`, no `GoogleService-Info.plist`, no Play
      // Services on the handset. The app keeps working - orders arrive on the
      // next refresh and the driver list is the source of truth either way - so
      // this is reported and swallowed rather than thrown.
      debugPrint('push unavailable: $error');
      return false;
    }

    try {
      // Android 13 and every iOS require this. A refusal is final until the
      // driver changes it in system settings, and `requestPermission` is the
      // only way to find out which it is.
      final NotificationSettings settings = await FirebaseMessaging.instance
          .requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        return false;
      }
    } on Object catch (error) {
      debugPrint('push permission failed: $error');
      return false;
    }

    _started = true;
    return true;
  }

  @override
  Future<String?> token() async {
    try {
      return await FirebaseMessaging.instance.getToken();
    } on Object catch (error) {
      debugPrint('push token unavailable: $error');
      return null;
    }
  }

  @override
  Stream<String> get tokenRefreshes =>
      FirebaseMessaging.instance.onTokenRefresh;

  @override
  Stream<PushMessage> get foreground =>
      FirebaseMessaging.onMessage.map(_convert);

  @override
  Stream<PushMessage> get opened =>
      FirebaseMessaging.onMessageOpenedApp.map(_convert);

  @override
  Future<PushMessage?> initialMessage() async {
    try {
      final RemoteMessage? message = await FirebaseMessaging.instance
          .getInitialMessage();
      return message == null ? null : _convert(message);
    } on Object catch (error) {
      debugPrint('push initial message unavailable: $error');
      return null;
    }
  }

  @override
  Future<void> deleteToken() async {
    try {
      await FirebaseMessaging.instance.deleteToken();
    } on Object catch (error) {
      // A token that could not be deleted is a token the server will prune the
      // first time a send to it comes back `UNREGISTERED`. Nothing here is
      // worth failing a sign-out over.
      debugPrint('push token deletion failed: $error');
    }
  }

  static PushMessage _convert(RemoteMessage message) => PushMessage(
    id: message.messageId ?? '',
    title: message.notification?.title,
    body: message.notification?.body,
    // Values are `Object?` on the wire even though FCM only transports strings,
    // so they are stringified rather than cast: a cast that throws here would
    // lose the message inside a stream nobody is catching for.
    data: message.data.map(
      (String key, Object? value) =>
          MapEntry<String, String>(key, value?.toString() ?? ''),
    ),
  );
}

/// A transport for a build that has none.
///
/// Used when [FirebasePushMessages.start] reports that Firebase is not
/// configured, so that everything downstream has an object to talk to instead
/// of a null to check. Its streams are empty rather than broken, which means a
/// `PushController` wired to one behaves exactly like one whose driver simply
/// has no new orders.
class DisabledPushMessages implements PushMessages {
  const DisabledPushMessages();

  @override
  Future<bool> start() async => false;

  @override
  Future<String?> token() async => null;

  @override
  Stream<String> get tokenRefreshes => const Stream<String>.empty();

  @override
  Stream<PushMessage> get foreground => const Stream<PushMessage>.empty();

  @override
  Stream<PushMessage> get opened => const Stream<PushMessage>.empty();

  @override
  Future<PushMessage?> initialMessage() async => null;

  @override
  Future<void> deleteToken() async {}
}
