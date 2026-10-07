/// Reading JSON without lying to the type system.
///
/// `json['price'] as int` is the usual shortcut and it is wrong twice over: a
/// whole number may arrive as `12` or `12.0` depending on the serialiser, and a
/// missing key throws a `TypeError` that surfaces as a red screen rather than as
/// something a customer can act on. Every reader here fails as an
/// [ApiException.malformed], which the UI already knows how to show.
library;

import '../core/api/api_exception.dart';

extension JsonReader on Map<String, Object?> {
  Map<String, Object?> obj(String key) {
    final Object? value = this[key];
    if (value is! Map<String, Object?>) {
      throw ApiException.malformed('Expected an object at "$key"');
    }
    return value;
  }

  Map<String, Object?>? objOrNull(String key) {
    final Object? value = this[key];
    return value is Map<String, Object?> ? value : null;
  }

  String str(String key) {
    final Object? value = this[key];
    if (value is! String) {
      throw ApiException.malformed('Expected a string at "$key"');
    }
    return value;
  }

  String? strOrNull(String key) {
    final Object? value = this[key];
    return value is String ? value : null;
  }

  /// Whole numbers, tolerant of `12.0` arriving where `12` was meant.
  int integer(String key) {
    final Object? value = this[key];
    if (value is! num) {
      throw ApiException.malformed('Expected a number at "$key"');
    }
    return value.toInt();
  }

  int integerOr(String key, int fallback) {
    final Object? value = this[key];
    return value is num ? value.toInt() : fallback;
  }

  int? integerOrNull(String key) {
    final Object? value = this[key];
    return value is num ? value.toInt() : null;
  }

  /// Only for genuinely fractional values - quantities and coordinates.
  /// Never for money, which is always whole halalas.
  double decimal(String key) {
    final Object? value = this[key];
    if (value is! num) {
      throw ApiException.malformed('Expected a number at "$key"');
    }
    return value.toDouble();
  }

  double decimalOr(String key, double fallback) {
    final Object? value = this[key];
    return value is num ? value.toDouble() : fallback;
  }

  bool boolean(String key, {bool fallback = false}) {
    final Object? value = this[key];
    return value is bool ? value : fallback;
  }

  DateTime dateTime(String key) {
    final DateTime? parsed = DateTime.tryParse(str(key));
    if (parsed == null) {
      throw ApiException.malformed('Expected an ISO-8601 instant at "$key"');
    }
    return parsed;
  }

  DateTime? dateTimeOrNull(String key) {
    final String? raw = strOrNull(key);
    return raw == null ? null : DateTime.tryParse(raw);
  }

  List<String> strings(String key) {
    final Object? value = this[key];
    return value is List<Object?>
        ? value.whereType<String>().toList()
        : const <String>[];
  }

  /// Maps a JSON array of objects, skipping nothing silently: an element of the
  /// wrong shape is a contract breach and is raised, not dropped.
  List<T> list<T>(String key, T Function(Map<String, Object?>) parse) {
    final Object? value = this[key];
    if (value == null) return <T>[];
    if (value is! List<Object?>) {
      throw ApiException.malformed('Expected an array at "$key"');
    }
    return value.map((Object? element) {
      if (element is! Map<String, Object?>) {
        throw ApiException.malformed('Expected objects in "$key"');
      }
      return parse(element);
    }).toList();
  }
}

/// A top-level reply that must be an object.
Map<String, Object?> asObject(Object? body) {
  if (body is! Map<String, Object?>) {
    throw const ApiException.malformed();
  }
  return body;
}

/// A top-level reply that must be an array of objects.
List<T> asList<T>(Object? body, T Function(Map<String, Object?>) parse) {
  if (body is! List<Object?>) {
    throw const ApiException.malformed();
  }
  return body.map((Object? element) {
    if (element is! Map<String, Object?>) {
      throw const ApiException.malformed();
    }
    return parse(element);
  }).toList();
}
