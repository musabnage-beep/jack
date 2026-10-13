import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../data/driver_repository.dart';
import '../models/earnings.dart';
import 'async_value.dart';

/// Pay earned and cash held.
///
/// One request answers all three windows, so switching tab is free and cannot
/// fail. That is why [setPeriod] does no I/O and notifies synchronously: the
/// figures for this week were already on the handset before the driver asked
/// for them, and a spinner between two numbers that arrived together would be
/// theatre.
///
/// The controller holds no notion of when a period starts. That arithmetic used
/// to live here and was moved to the server, where the branch's own calendar
/// is - a week that begins on a Saturday in Riyadh, whatever the handset's
/// timezone has to say about it.
class EarningsController extends ChangeNotifier {
  EarningsController(this._drivers);

  final DriverRepository _drivers;

  AsyncValue<DriverEarningsSummary> _summary =
      const AsyncValue<DriverEarningsSummary>.idle();
  AsyncValue<DriverEarningsSummary> get summary => _summary;

  EarningsPeriod _period = EarningsPeriod.today;
  EarningsPeriod get period => _period;

  Future<void> load() async {
    _summary = _summary.toBusy();
    notifyListeners();
    await _read();
  }

  Future<void> refresh() => _read();

  void setPeriod(EarningsPeriod period) {
    if (_period == period) return;
    _period = period;
    notifyListeners();
  }

  void reset() {
    _summary = const AsyncValue<DriverEarningsSummary>.idle();
    _period = EarningsPeriod.today;
    notifyListeners();
  }

  Future<void> _read() async {
    try {
      _summary = AsyncValue<DriverEarningsSummary>.data(
        await _drivers.earningsSummary(),
      );
    } on ApiException catch (error) {
      _summary = AsyncValue<DriverEarningsSummary>.failure(error);
    }
    notifyListeners();
  }
}
