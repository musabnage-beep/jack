import 'json.dart';

/// One page of a list endpoint. Mirrors `Paginated<T>` in `@jack/contracts`.
class Paginated<T> {
  const Paginated({
    required this.items,
    required this.page,
    required this.total,
    required this.hasNext,
  });

  factory Paginated.fromJson(
    Map<String, Object?> json,
    T Function(Map<String, Object?>) parse,
  ) => Paginated<T>(
    items: json.list<T>('items', parse),
    page: json.integerOr('page', 1),
    total: json.integerOr('total', 0),
    hasNext: json.boolean('hasNext'),
  );

  final List<T> items;
  final int page;
  final int total;
  final bool hasNext;

  static Paginated<T> empty<T>() =>
      Paginated<T>(items: <T>[], page: 1, total: 0, hasNext: false);
}
