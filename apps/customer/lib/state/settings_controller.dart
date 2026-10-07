import 'package:flutter/foundation.dart';

import '../data/catalog_repository.dart';
import '../models/settings.dart';

/// The store's public configuration, fetched once at launch.
///
/// There is no [AsyncValue] here on purpose. Nothing in the app waits on these
/// values or shows a spinner for them: [StoreSettings.fallback] is a usable
/// answer from the first frame, and the fetch quietly replaces it. A failure is
/// swallowed for the same reason - a customer must not be shown "could not load
/// settings" over a catalogue that works perfectly well without them.
class SettingsController extends ChangeNotifier {
  SettingsController(this._catalog);

  final CatalogRepository _catalog;

  StoreSettings _settings = const StoreSettings.fallback();
  StoreSettings get settings => _settings;

  Future<void> bootstrap() async {
    try {
      _settings = await _catalog.publicSettings();
      notifyListeners();
    } on Object {
      // Keep the fallback. See above.
    }
  }
}
