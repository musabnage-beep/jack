import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/location.dart';
import '../core/preferences.dart';
import '../data/catalog_repository.dart';
import '../models/branch.dart';
import '../models/common.dart';
import 'async_value.dart';

/// Which store the customer is shopping from.
///
/// This is the most consequential piece of state in the app: a product's price
/// and whether it exists at all are properties of a shelf in one branch, so a
/// screen with no branch has nothing true to show. The choice is persisted, and
/// restored on the next launch, because being asked "which store?" every morning
/// is the fastest way to make a grocery app feel like paperwork.
///
/// The selection is *validated* on restore rather than trusted. A branch can be
/// closed permanently between two launches, and a stale id would produce a home
/// screen of 404s with no explanation.
class BranchController extends ChangeNotifier {
  BranchController({
    required CatalogRepository catalog,
    required Preferences preferences,
    LocationService location = const LocationService(),
  }) : _catalog = catalog,
       _preferences = preferences,
       _location = location;

  final CatalogRepository _catalog;
  final Preferences _preferences;
  final LocationService _location;

  AsyncValue<List<Branch>> _branches = const AsyncValue<List<Branch>>.idle();
  Branch? _selected;
  LocationFailure? _locationFailure;

  AsyncValue<List<Branch>> get branches => _branches;
  Branch? get selected => _selected;
  String? get branchId => _selected?.id;
  bool get hasBranch => _selected != null;

  /// Why the nearest-branch sort could not be used. Not an error: the list is
  /// still shown, just unsorted, and this explains the missing distances.
  LocationFailure? get locationFailure => _locationFailure;

  /// Loads the branch list and restores the saved selection if it is still real.
  Future<void> bootstrap() async {
    await load();

    final String? savedId = _preferences.branchId;
    final List<Branch>? list = _branches.valueOrNull;
    if (savedId == null || list == null) return;

    for (final Branch branch in list) {
      if (branch.id == savedId && branch.isActive) {
        _selected = branch;
        notifyListeners();
        return;
      }
    }

    // The saved branch is gone or closed. Forget it rather than leaving a
    // pointer to a store that will 404 on every product request.
    await _preferences.setBranchId(null);
  }

  Future<void> load() async {
    _branches = _branches.toBusy();
    notifyListeners();
    try {
      _branches = AsyncValue<List<Branch>>.data(await _catalog.branches());
    } on ApiException catch (error) {
      _branches = AsyncValue<List<Branch>>.failure(error);
    }
    notifyListeners();
  }

  /// Re-sorts the list by distance from the device, and reports why if it can't.
  ///
  /// A refusal is not a failure of the screen: the branches are still listed and
  /// still selectable by hand, so the previous list is kept rather than replaced
  /// with an error.
  Future<void> loadNearest() async {
    _branches = _branches.toBusy();
    _locationFailure = null;
    notifyListeners();

    final LocationResult position = await _location.current();
    final Coordinates? at = position.coordinates;

    if (at == null) {
      _locationFailure = position.failure;
      await load();
      return;
    }

    try {
      _branches = AsyncValue<List<Branch>>.data(
        await _catalog.nearestBranches(at),
      );
    } on ApiException catch (error) {
      _branches = AsyncValue<List<Branch>>.failure(error);
    }
    notifyListeners();
  }

  Future<void> select(Branch branch) async {
    if (_selected?.id == branch.id) return;
    _selected = branch;
    await _preferences.setBranchId(branch.id);
    await _preferences.setOnboarded();
    notifyListeners();
  }

  /// Replaces the selected branch with the detail response, which is the only
  /// one carrying `hours` and the server-evaluated `isOpenNow`.
  Future<void> refreshSelected() async {
    final String? id = branchId;
    if (id == null) return;
    try {
      _selected = await _catalog.branch(id);
      notifyListeners();
    } on ApiException {
      // The branch we already hold is still the customer's choice; failing to
      // refresh its opening hours is not a reason to unselect it.
    }
  }
}
