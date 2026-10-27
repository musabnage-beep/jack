import 'dart:async';
import 'dart:io' show Platform;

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

  /// Whether the platform will keep delivering fixes with the screen locked.
  /// What earns it differs by platform - see [GeolocatorLocationSource._classify].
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
    //
    // On iOS the same call returns the status already held without showing
    // anything: geolocator asks for When In Use whenever that plist key is
    // present, so there is no Always dialog for it to raise. iOS does not need
    // one to track in the background - see [_classify].
    if (permission == LocationPermission.whileInUse) {
      permission = await Geolocator.requestPermission();
    }

    return _classify(permission);
  }

  /// What a permission means, which is not the same thing on the two platforms.
  ///
  /// On Android "while in use" is exactly what it says: the fixes stop when the
  /// screen locks, and only "Allow all the time" keeps them coming.
  ///
  /// On iOS it does not mean that. An app holding When In Use may keep a stream
  /// running in the background as long as it declared the `location` background
  /// mode and set `allowsBackgroundLocationUpdates` - iOS treats the blue status
  /// bar indicator as the user's notice that it is happening, and that is what
  /// [_appleSettings] turns on. Reporting it as foreground-only would put a
  /// warning in front of the driver about a limitation they do not have.
  ///
  /// The iPhone's one real limit is that tracking must be *started* in the
  /// foreground, which it is: a driver accepts an order on screen. An app killed
  /// by the system is not relaunched to resume, and nothing here claims it is.
  ///
  /// `always` is reachable on iOS only if the driver raises it in Settings
  /// themselves; geolocator asks for When In Use and never offers the upgrade,
  /// because this app ships `NSLocationWhenInUseUsageDescription`.
  LocationAccess _classify(LocationPermission permission) =>
      switch (permission) {
        LocationPermission.always => const LocationGranted(inBackground: true),
        LocationPermission.whileInUse => LocationGranted(
          inBackground: Platform.isIOS,
        ),
        LocationPermission.denied => const LocationBlocked(
          LocationBlock.denied,
        ),
        LocationPermission.deniedForever => const LocationBlocked(
          LocationBlock.deniedForever,
        ),
        LocationPermission.unableToDetermine => const LocationBlocked(
          LocationBlock.unavailable,
        ),
      };

  @override
  Stream<LocationFix> watch({required bool withBackgroundService}) {
    // Branching here is not a nicety. The settings classes are not interchangeable
    // wrappers over one set of options: each one serialises its own keys, and the
    // native side reads the keys it expects out of that map and takes the absence
    // of a key as a "no". Android settings sent to an iPhone therefore do not
    // degrade - they disable background tracking outright, silently, on one
    // platform only. See [_appleSettings].
    return Geolocator.getPositionStream(
      locationSettings: Platform.isIOS
          ? _appleSettings(withBackgroundService: withBackgroundService)
          : _androidSettings(withBackgroundService: withBackgroundService),
    ).map(_toFix);
  }

  static AndroidSettings _androidSettings({
    required bool withBackgroundService,
  }) => AndroidSettings(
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
  );

  /// The same stream on iOS, where background delivery is a flag rather than a
  /// service.
  ///
  /// [AndroidSettings] does not serialise `allowBackgroundLocationUpdates`, and
  /// `PositionStreamHandler.m` reads exactly that key out of the arguments map.
  /// Handed Android settings, it finds nothing, `[nil boolValue]` is `NO`, and
  /// `allowsBackgroundLocationUpdates` stays off - so iOS suspends the stream the
  /// moment the app leaves the foreground. That is the one failure this feature
  /// exists to prevent, and it would have arrived with no error to read.
  ///
  /// There is no interval to ask for: iOS has no equivalent, and the chip reports
  /// when it has something to report. [kLocationSampleInterval] is unused on this
  /// path, and `shouldReportFix` still decides what reaches the radio.
  static AppleSettings _appleSettings({
    required bool withBackgroundService,
  }) => AppleSettings(
    accuracy: LocationAccuracy.high,
    distanceFilter: 0,
    // Claimed only while a delivery is running. The plugin checks
    // `UIBackgroundModes` before honouring it, so the flag cannot crash an
    // app that forgot the plist key - but a stream opened merely to show the
    // driver their own position has no business asking iOS for background
    // time, and App Review notices a background mode nothing needs.
    allowBackgroundLocationUpdates: withBackgroundService,
    // The blue pill in the status bar: the iOS counterpart of the Android
    // notification above. A driver whose position is being sent to a customer
    // can see on the lock screen that it is.
    showBackgroundLocationIndicator: withBackgroundService,
    // iOS pauses updates when it decides the driver has stopped moving and
    // resumes on a delegate callback this plugin does not implement, so a
    // pause here is permanent. A rider waiting at a compound gate would stop
    // existing on the customer's map and never come back.
    pauseLocationUpdatesAutomatically: false,
    // Says this is a vehicle, which keeps CLLocationManager on its navigation
    // power profile instead of the one it uses for a phone being walked.
    activityType: ActivityType.automotiveNavigation,
  );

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
