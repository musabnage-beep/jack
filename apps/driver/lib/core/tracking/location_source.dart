import 'dart:async';

import 'package:geolocator/geolocator.dart';

import '../../models/location_fix.dart';
import 'tracking_rules.dart';

/// Why the phone is not producing fixes.
///
/// Five outcomes rather than one null, because they need five different answers
/// from the driver. "Turn on location services" and "allow the app to use your
/// location" are different settings screens; [deniedForever] is the only case
/// where sending the driver to the OS settings page is right, since asking again
/// would silently do nothing; and [backgroundDenied] is the one where tracking
/// genuinely works, but only while the driver is looking at the screen.
///
/// Nothing here is ever reported to the driver as "tracking is on". A phone that
/// cannot see the sky is a fact the app states, not one it papers over.
enum LocationBlock {
  /// Location services are switched off for the whole device.
  serviceDisabled,

  /// The driver said no, but may be asked again.
  denied,

  /// The driver said no permanently. Only the settings page can undo it.
  deniedForever,

  /// Foreground access granted, "Allow all the time" refused. Fixes stop when
  /// the phone is locked, so the driver has to be told that in as many words.
  backgroundDenied,

  /// The platform refused for a reason it did not name.
  unavailable,
}

/// The outcome of asking for permission to track.
///
/// [granted] carries whether background access came with it, because that
/// single bit decides whether the app may promise a customer a moving map for
/// the rest of the journey or only for as long as the driver holds the phone.
sealed class LocationAccess {
  const LocationAccess();
}

final class LocationGranted extends LocationAccess {
  const LocationGranted({required this.inBackground});

  /// Whether Android will keep delivering fixes with the screen locked.
  final bool inBackground;
}

final class LocationBlocked extends LocationAccess {
  const LocationBlocked(this.reason);

  final LocationBlock reason;
}

/// The device's GPS, behind an interface.
///
/// An interface because every test in this app would otherwise need a real chip
/// and a real sky. The production implementation is the only thing that touches
/// `geolocator`; the queue, the uploader and the controller are all written
/// against this, and none of them can tell a fake from a motorbike.
abstract class LocationSource {
  /// Asks for whatever access is still missing, in the order Android requires:
  /// service first, foreground permission second, background permission third.
  Future<LocationAccess> request();

  /// Reports what is currently granted without prompting for anything.
  Future<LocationAccess> check();

  /// A stream of real readings, at the sampled interval and distance.
  ///
  /// [withBackgroundService] puts up the permanent notification and starts the
  /// `location`-typed foreground service, which is what stops Android from
  /// throttling the stream to a few fixes an hour once the screen goes off.
  Stream<LocationFix> watch({required bool withBackgroundService});

  /// Opens the OS settings page. The only useful response to [LocationBlock.deniedForever].
  Future<void> openSettings();
}

/// The real one.
class GeolocatorLocationSource implements LocationSource {
  const GeolocatorLocationSource();

  @override
  Future<LocationAccess> check() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return const LocationBlocked(LocationBlock.serviceDisabled);
    }
    return _classify(await Geolocator.checkPermission());
  }

  @override
  Future<LocationAccess> request() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      // Deliberately not `openLocationSettings()` from here. Yanking a driver
      // out of the order screen mid-tap is worse than telling them what is
      // wrong and letting them decide when to fix it.
      return const LocationBlocked(LocationBlock.serviceDisabled);
    }

    LocationPermission permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }

    // Android will not grant "always" from the same dialog as "while in use":
    // the second request is what sends the driver to the settings page where
    // "Allow all the time" lives. Asking for it only once foreground access is
    // already held is not politeness, it is the documented sequence - asked any
    // earlier, the platform refuses it outright.
    if (permission == LocationPermission.whileInUse) {
      permission = await Geolocator.requestPermission();
    }

    return _classify(permission);
  }

  LocationAccess _classify(
    LocationPermission permission,
  ) => switch (permission) {
    LocationPermission.always => const LocationGranted(inBackground: true),
    LocationPermission.whileInUse => const LocationGranted(inBackground: false),
    LocationPermission.denied => const LocationBlocked(LocationBlock.denied),
    LocationPermission.deniedForever => const LocationBlocked(
      LocationBlock.deniedForever,
    ),
    LocationPermission.unableToDetermine => const LocationBlocked(
      LocationBlock.unavailable,
    ),
  };

  @override
  Stream<LocationFix> watch({required bool withBackgroundService}) {
    return Geolocator.getPositionStream(
      locationSettings: AndroidSettings(
        // A customer's map is drawn in metres, not kilometres, and a rider
        // threading between two parallel streets is the case that a medium
        // accuracy fix gets visibly wrong.
        accuracy: LocationAccuracy.high,
        // Zero, so the platform hands over every sample and the app decides
        // which are worth a radio. A fifty-metre `distanceFilter` would look
        // like the same rule and is not: it would silence a driver stuck at a
        // level crossing completely, and the heartbeat that stops "parked" from
        // reading as "phone dead" would never be given a fix to send. The chip
        // is awake at this interval either way; the upload is the part that
        // costs, and `shouldReportFix` is what gates it.
        distanceFilter: 0,
        intervalDuration: kLocationSampleInterval,
        foregroundNotificationConfig: withBackgroundService
            ? const ForegroundNotificationConfig(
                notificationTitle: 'جاك - توصيل جارٍ',
                notificationText: 'يتم إرسال موقعك للعميل حتى تسليم الطلب',
                enableWakeLock: true,
                setOngoing: true,
              )
            : null,
      ),
    ).map(_toFix);
  }

  /// Converts a platform reading, preserving "unknown" wherever the platform
  /// said it.
  ///
  /// geolocator reports 0 for a heading and speed it does not have, and 0 is a
  /// real value for both - due north, and stationary. Anything at or below zero
  /// is therefore sent as null rather than as a measurement nobody took.
  static LocationFix _toFix(Position position) => LocationFix(
    latitude: position.latitude,
    longitude: position.longitude,
    accuracy: position.accuracy > 0 ? position.accuracy : null,
    speed: position.speed > 0 ? position.speed : null,
    heading: position.heading > 0 ? position.heading : null,
    // `timestamp` is when the chip took the reading. Using `DateTime.now()`
    // here would restamp a queued fix as current the moment it was read, which
    // is the one falsehood this feature exists to avoid.
    recordedAt: position.timestamp.toUtc(),
  );

  @override
  Future<void> openSettings() async {
    await Geolocator.openAppSettings();
  }
}

extension LocationBlockMessage on LocationBlock {
  /// What the driver is told, and what they can do about it.
  String get message => switch (this) {
    LocationBlock.serviceDisabled =>
      'خدمة الموقع مغلقة على جهازك. فعّلها ليتمكن العميل من متابعة الطلب.',
    LocationBlock.denied =>
      'لم تسمح بالوصول إلى موقعك، ولن يرى العميل مكانك أثناء التوصيل.',
    LocationBlock.deniedForever =>
      'إذن الموقع مرفوض نهائياً. افتح إعدادات التطبيق للسماح به.',
    LocationBlock.backgroundDenied =>
      'الموقع مسموح أثناء استخدام التطبيق فقط. اختر "طوال الوقت" ليستمر التتبع والشاشة مقفلة.',
    LocationBlock.unavailable =>
      'تعذر تحديد موقعك الآن. سنحاول مرة أخرى تلقائياً.',
  };
}
