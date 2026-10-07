/// One reading off the GPS chip.
///
/// Mirrors `locationFixSchema` in `@jack/contracts`, and carries exactly what
/// that schema carries - no driver id, no order id. Which driver this is comes
/// from the session on the server, and which order comes from the path, so
/// neither is a field this app is able to get wrong or to forge.
///
/// [recordedAt] is when the chip took the reading, never when the upload left.
/// A phone that spent four minutes under a flyover hands over four minutes of
/// genuinely timestamped history when it reconnects, and the server orders the
/// trail by these instants. Restamping one as "now" on the way out would turn a
/// real measurement into a fabricated one, which is the single thing this
/// feature must not do.
class LocationFix {
  const LocationFix({
    required this.latitude,
    required this.longitude,
    required this.recordedAt,
    this.accuracy,
    this.speed,
    this.heading,
  });

  final double latitude;
  final double longitude;

  /// Radius of 68% confidence in metres, as the platform reports it.
  final double? accuracy;

  /// Ground speed in metres per second. Null when the platform cannot tell.
  final double? speed;

  /// Degrees clockwise from true north. Null when the device is not moving.
  ///
  /// Null and zero are different facts: a heading of 0 is due north. The three
  /// optional fields stay nullable rather than defaulted for that reason.
  final double? heading;

  final DateTime recordedAt;

  /// The wire shape. Sent in UTC with an offset, which is what the server's
  /// `z.string().datetime({ offset: true })` requires.
  Map<String, Object?> toJson() => <String, Object?>{
    'latitude': latitude,
    'longitude': longitude,
    'accuracy': accuracy,
    'speed': speed,
    'heading': heading,
    'recordedAt': recordedAt.toUtc().toIso8601String(),
  };

  /// Rebuilds a fix parked on disk while the phone had no signal.
  ///
  /// Returns null rather than throwing on anything it cannot read. A corrupt
  /// entry in a queue that survived an app kill must cost one breadcrumb, not
  /// the driver's whole trail and certainly not a crash on launch.
  static LocationFix? tryFromJson(Object? source) {
    if (source is! Map<String, Object?>) return null;

    final Object? latitude = source['latitude'];
    final Object? longitude = source['longitude'];
    final Object? recordedAt = source['recordedAt'];
    if (latitude is! num || longitude is! num || recordedAt is! String) {
      return null;
    }

    final DateTime? at = DateTime.tryParse(recordedAt);
    if (at == null) return null;

    return LocationFix(
      latitude: latitude.toDouble(),
      longitude: longitude.toDouble(),
      recordedAt: at,
      accuracy: (source['accuracy'] as num?)?.toDouble(),
      speed: (source['speed'] as num?)?.toDouble(),
      heading: (source['heading'] as num?)?.toDouble(),
    );
  }

  @override
  String toString() =>
      'LocationFix($latitude, $longitude at ${recordedAt.toUtc().toIso8601String()})';
}
