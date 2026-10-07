import 'package:geolocator/geolocator.dart';

import '../models/common.dart';

/// Why the app does not have a position.
///
/// Four distinct outcomes, not one null. "Turn on location services" and "allow
/// the app to use your location" are different settings screens, and
/// [deniedForever] is the only one where sending the customer to the OS settings
/// page is the right move - asking again would silently do nothing.
enum LocationFailure { serviceDisabled, denied, deniedForever, unavailable }

class LocationResult {
  const LocationResult.success(this.coordinates) : failure = null;
  const LocationResult.failed(this.failure) : coordinates = null;

  final Coordinates? coordinates;
  final LocationFailure? failure;

  bool get isSuccess => coordinates != null;
}

/// Reads the device position, once, on demand.
///
/// There is no continuous stream anywhere in this app. A customer's live
/// location is needed to pick a nearby branch and to drop a pin on a new
/// address, and nothing else - the store handles delivery, so there is no
/// journey to follow. Watching position in the background would drain a battery
/// to no purpose and collect a movement history nobody asked for.
class LocationService {
  const LocationService();

  Future<LocationResult> current() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return const LocationResult.failed(LocationFailure.serviceDisabled);
    }

    LocationPermission permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }

    if (permission == LocationPermission.deniedForever) {
      return const LocationResult.failed(LocationFailure.deniedForever);
    }
    if (permission == LocationPermission.denied) {
      return const LocationResult.failed(LocationFailure.denied);
    }

    try {
      final Position position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.medium,
          // A branch is picked by kilometres, so a rooftop-accurate fix is not
          // worth making someone stare at a spinner for. The timeout is a real
          // answer: indoors, a high-accuracy request can simply never return.
          timeLimit: Duration(seconds: 12),
        ),
      );
      return LocationResult.success(
        Coordinates(latitude: position.latitude, longitude: position.longitude),
      );
    } on Object {
      return const LocationResult.failed(LocationFailure.unavailable);
    }
  }

  /// Opens the OS settings page. The only useful response to [deniedForever],
  /// because the permission dialog will never appear again.
  Future<bool> openSettings() => Geolocator.openAppSettings();
}

extension LocationFailureMessage on LocationFailure {
  String get message => switch (this) {
    LocationFailure.serviceDisabled =>
      'خدمة الموقع مغلقة على جهازك. فعّلها لاختيار أقرب فرع.',
    LocationFailure.denied =>
      'لم نتمكن من الوصول إلى موقعك. يمكنك اختيار الفرع يدوياً.',
    LocationFailure.deniedForever =>
      'إذن الموقع مرفوض. افتح إعدادات التطبيق للسماح به.',
    LocationFailure.unavailable =>
      'تعذر تحديد موقعك الآن. يمكنك اختيار الفرع يدوياً.',
  };
}
