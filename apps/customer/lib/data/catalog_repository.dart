import '../core/api/api_client.dart';
import '../models/branch.dart';
import '../models/catalog.dart';
import '../models/common.dart';
import '../models/json.dart';
import '../models/settings.dart';

/// Everything a customer can browse without signing in.
///
/// Every product call carries a `branchId`, because a product's price and
/// availability are properties of a shelf in a particular store, not of the
/// catalogue. There is no branch-less way to ask what something costs, and that
/// is deliberate.
class CatalogRepository {
  const CatalogRepository(this._api);

  final ApiClient _api;

  Future<List<Branch>> branches() async => asList(
    await _api.get('/branches', authenticated: false),
    Branch.fromJson,
  );

  /// Nearest first, with `distanceMeters` and `withinCoverage` filled in.
  Future<List<Branch>> nearestBranches(Coordinates at) async => asList(
    await _api.get(
      '/branches/nearest',
      authenticated: false,
      query: <String, String>{
        'latitude': at.latitude.toString(),
        'longitude': at.longitude.toString(),
      },
    ),
    Branch.fromJson,
  );

  /// The detail endpoint, which is the only one that returns `hours` and the
  /// server-evaluated `isOpenNow`.
  Future<Branch> branch(String id) async => Branch.fromJson(
    asObject(await _api.get('/branches/$id', authenticated: false)),
  );

  /// The active category tree, already nested.
  Future<List<Category>> categories() async => asList(
    await _api.get('/categories', authenticated: false),
    Category.fromJson,
  );

  Future<Paginated<Product>> products({
    required String branchId,
    int page = 1,
    int limit = 20,
    String? categoryId,
    String? search,
    bool inStockOnly = false,
    String sortBy = 'relevance',
  }) async {
    final Map<String, String> query = <String, String>{
      'branchId': branchId,
      'page': '$page',
      'limit': '$limit',
      'sortBy': sortBy,
      'categoryId': ?categoryId,
      if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
      if (inStockOnly) 'inStockOnly': 'true',
    };

    return Paginated<Product>.fromJson(
      asObject(await _api.get('/products', authenticated: false, query: query)),
      Product.fromJson,
    );
  }

  Future<Product> product(String id, {required String branchId}) async =>
      Product.fromJson(
        asObject(
          await _api.get(
            '/products/$id',
            authenticated: false,
            query: <String, String>{'branchId': branchId},
          ),
        ),
      );

  /// Store-wide values the app needs before anyone signs in - the VAT rate to
  /// label a total with, the support number, which payment methods are on.
  Future<StoreSettings> publicSettings() async => StoreSettings.fromJson(
    asObject(await _api.get('/settings', authenticated: false)),
  );
}
