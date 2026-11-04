import 'dart:async';

// `Category` is also a Flutter annotation class; ours is the catalogue node.
import 'package:flutter/foundation.dart' hide Category;

import '../core/api/api_exception.dart';
import '../data/catalog_repository.dart';
import '../models/catalog.dart';
import '../models/common.dart';
import 'async_value.dart';

/// The category tree, fetched once and kept.
///
/// Categories belong to the chain, not to a branch: switching store changes what
/// is on the shelves and what it costs, never what the aisles are called. So this
/// survives a branch change, and refetching on every home-screen visit would be a
/// round trip that can only return the same answer.
class CatalogController extends ChangeNotifier {
  CatalogController(this._repository);

  final CatalogRepository _repository;

  AsyncValue<List<Category>> _categories =
      const AsyncValue<List<Category>>.idle();

  AsyncValue<List<Category>> get categories => _categories;

  /// Flat lookup by id, for turning a product's `categoryId` into a name without
  /// walking the tree at every list row.
  Map<String, Category> get byId => <String, Category>{
    for (final Category root in _categories.valueOrNull ?? <Category>[])
      for (final Category node in root.subtree) node.id: node,
  };

  Future<void> load({bool force = false}) async {
    if (!force && _categories.hasValue) return;

    _categories = _categories.toBusy();
    notifyListeners();
    try {
      _categories = AsyncValue<List<Category>>.data(
        await _repository.categories(),
      );
    } on ApiException catch (error) {
      _categories = AsyncValue<List<Category>>.failure(error);
    }
    notifyListeners();
  }
}

/// How a product list is being narrowed. Immutable so that a change is a new
/// object, which is what lets the controller tell "same query, next page" from
/// "different query, start over".
@immutable
class ProductQuery {
  const ProductQuery({
    this.categoryId,
    this.search,
    this.inStockOnly = false,
    this.sortBy = 'relevance',
  });

  final String? categoryId;
  final String? search;
  final bool inStockOnly;
  final String sortBy;

  ProductQuery copyWith({
    String? categoryId,
    String? search,
    bool? inStockOnly,
    String? sortBy,
    bool clearCategory = false,
    bool clearSearch = false,
  }) => ProductQuery(
    categoryId: clearCategory ? null : categoryId ?? this.categoryId,
    search: clearSearch ? null : search ?? this.search,
    inStockOnly: inStockOnly ?? this.inStockOnly,
    sortBy: sortBy ?? this.sortBy,
  );

  @override
  bool operator ==(Object other) =>
      other is ProductQuery &&
      other.categoryId == categoryId &&
      other.search == search &&
      other.inStockOnly == inStockOnly &&
      other.sortBy == sortBy;

  @override
  int get hashCode => Object.hash(categoryId, search, inStockOnly, sortBy);
}

/// One product listing: a query, its pages, and how to ask for the next one.
///
/// Created per screen rather than app-wide. Two listings are open at once as soon
/// as a customer taps a category from a search result, and a single shared list
/// would have the back navigation show the wrong products.
///
/// The first page is a whole-screen [AsyncValue]; every page after it is not.
/// Replacing a screenful of products with a spinner because page four is loading
/// is the failure mode this separation exists to prevent - hence
/// [isLoadingMore] and [loadMoreError] beside, not inside, [products].
class ProductListController extends ChangeNotifier {
  ProductListController({
    required CatalogRepository repository,
    required String branchId,
    ProductQuery query = const ProductQuery(),
  }) : _repository = repository,
       _branchId = branchId,
       _query = query;

  static const int _pageSize = 20;

  final CatalogRepository _repository;
  String _branchId;
  ProductQuery _query;

  AsyncValue<List<Product>> _products = const AsyncValue<List<Product>>.idle();
  int _page = 0;
  bool _hasNext = true;
  int _total = 0;
  bool _isLoadingMore = false;
  ApiException? _loadMoreError;

  /// Guards against a stale page landing after the query changed. Every reset
  /// bumps it; a response tagged with an older value is dropped rather than
  /// appended to a list it does not belong to.
  int _generation = 0;

  AsyncValue<List<Product>> get products => _products;
  ProductQuery get query => _query;
  bool get hasNext => _hasNext;
  bool get isLoadingMore => _isLoadingMore;
  ApiException? get loadMoreError => _loadMoreError;
  int get total => _total;

  List<Product>? _offers;
  List<Product>? _offersFrom;

  /// The discounted shelf, deepest discount first.
  ///
  /// Derived rather than stored, but cached against the list it was derived
  /// from. The offers card on the home screen also watches the basket, so it
  /// rebuilds on every tap of a "+" button, and filtering and sorting the whole
  /// loaded catalogue inside that build redid O(n log n) of work for a change
  /// that cannot affect the answer.
  ///
  /// The cache is keyed on the *identity* of the product list rather than on a
  /// flag cleared by hand. Every path that changes the catalogue - `refresh`, a
  /// landed page, a branch switch - assigns a new list, so this invalidates
  /// itself and no future assignment can forget to.
  List<Product> get offers {
    final List<Product> loaded = _products.valueOrNull ?? const <Product>[];
    final List<Product>? cached = _offers;
    if (cached != null && identical(_offersFrom, loaded)) return cached;

    final List<Product> computed =
        <Product>[
          for (final Product product in loaded)
            if (product.isDiscounted && product.isPurchasable) product,
        ]..sort(
          (Product a, Product b) =>
              b.discountBasisPoints.compareTo(a.discountBasisPoints),
        );

    _offersFrom = loaded;
    _offers = computed;
    return computed;
  }

  set branchId(String value) {
    if (_branchId == value) return;
    _branchId = value;
    unawaited(refresh());
  }

  void setQuery(ProductQuery value) {
    if (_query == value) return;
    _query = value;
    unawaited(refresh());
  }

  Future<void> refresh() async {
    _generation++;
    _page = 0;
    _hasNext = true;
    _loadMoreError = null;
    _products = _products.toBusy();
    notifyListeners();
    await _fetch(_generation, replace: true);
  }

  /// Loads the first page if nothing has been asked for yet. Safe to call from
  /// `initState` and from a rebuild - it is a no-op once a page has landed.
  Future<void> loadInitial() async {
    if (_products.hasValue || _products.isBusy) return;
    await refresh();
  }

  Future<void> loadMore() async {
    if (_isLoadingMore || !_hasNext || !_products.hasValue) return;
    _isLoadingMore = true;
    _loadMoreError = null;
    notifyListeners();
    await _fetch(_generation, replace: false);
  }

  Future<void> _fetch(int generation, {required bool replace}) async {
    try {
      final Paginated<Product> page = await _repository.products(
        branchId: _branchId,
        page: _page + 1,
        limit: _pageSize,
        categoryId: _query.categoryId,
        search: _query.search,
        inStockOnly: _query.inStockOnly,
        sortBy: _query.sortBy,
      );

      if (generation != _generation) return;

      _page = page.page;
      _hasNext = page.hasNext;
      _total = page.total;
      _products = AsyncValue<List<Product>>.data(
        replace
            ? page.items
            : <Product>[..._products.valueOrNull ?? <Product>[], ...page.items],
      );
    } on ApiException catch (error) {
      if (generation != _generation) return;
      if (replace) {
        _products = AsyncValue<List<Product>>.failure(error);
      } else {
        // The pages already on screen are still valid. A failed "load more"
        // gets a retry strip at the bottom, not an error page over the results
        // the customer was reading.
        _loadMoreError = error;
      }
    } finally {
      if (generation == _generation) {
        _isLoadingMore = false;
        notifyListeners();
      }
    }
  }
}
