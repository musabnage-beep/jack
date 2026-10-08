import 'enums.dart';
import 'json.dart';

/// Bilingual free text. Arabic is mandatory; English is optional at launch.
class LocalizedText {
  const LocalizedText({required this.ar, this.en});

  factory LocalizedText.fromJson(Map<String, Object?> json) =>
      LocalizedText(ar: json.str('ar'), en: json.strOrNull('en'));

  final String ar;
  final String? en;

  /// Arabic is the fallback, not English.
  ///
  /// `en` is nullable in the contract precisely because a product may not have
  /// been translated yet. Falling back to Arabic shows the customer the real
  /// name of the thing; falling back to an empty string would show them a blank
  /// row and no way to guess what it was.
  String resolve(AppLocale locale) {
    if (locale == AppLocale.en) {
      final String? english = en;
      if (english != null && english.isNotEmpty) return english;
    }
    return ar;
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'ar': ar,
    if (en != null) 'en': en,
  };
}

class Coordinates {
  const Coordinates({required this.latitude, required this.longitude});

  factory Coordinates.fromJson(Map<String, Object?> json) => Coordinates(
    latitude: json.decimal('latitude'),
    longitude: json.decimal('longitude'),
  );

  final double latitude;
  final double longitude;

  Map<String, Object?> toJson() => <String, Object?>{
    'latitude': latitude,
    'longitude': longitude,
  };

  /// Compared by value, because the tracking map is a plain value object and
  /// "did the pin move" has to be a question a test can ask without a map
  /// surface in front of it.
  @override
  bool operator ==(Object other) =>
      other is Coordinates &&
      other.latitude == latitude &&
      other.longitude == longitude;

  @override
  int get hashCode => Object.hash(latitude, longitude);

  @override
  String toString() => 'Coordinates($latitude, $longitude)';
}

/// The pagination envelope every list endpoint returns.
class Paginated<T> {
  const Paginated({
    required this.items,
    required this.page,
    required this.limit,
    required this.total,
    required this.totalPages,
    required this.hasNext,
  });

  factory Paginated.fromJson(
    Map<String, Object?> json,
    T Function(Map<String, Object?>) parse,
  ) => Paginated<T>(
    items: json.list<T>('items', parse),
    page: json.integerOr('page', 1),
    limit: json.integerOr('limit', 20),
    total: json.integerOr('total', 0),
    totalPages: json.integerOr('totalPages', 0),
    hasNext: json.boolean('hasNext'),
  );

  const Paginated.empty()
    : items = const <Never>[],
      page = 1,
      limit = 20,
      total = 0,
      totalPages = 0,
      hasNext = false;

  final List<T> items;
  final int page;
  final int limit;
  final int total;
  final int totalPages;
  final bool hasNext;

  bool get isEmpty => items.isEmpty;
}
