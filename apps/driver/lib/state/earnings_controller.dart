import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../data/driver_repository.dart';
import '../models/earnings.dart';
import 'async_value.dart';

/// The window the المستحقات tab is showing.
enum EarningsRange {
  today('اليوم'),
  week('آخر ٧ أيام'),
  month('آخر ٣٠ يوماً');

  const EarningsRange(this.label);

  final String label;

  /// The start of the window, as a UTC instant.
  ///
  /// "Today" means today *in Riyadh*, not in whatever timezone the handset is
  /// set to. A driver whose phone is still on another country's clock would
  /// otherwise be shown a day that started at the wrong hour and be unable to
  /// reconcile the cash in their pocket.
  DateTime startFrom(DateTime now) {
    final DateTime local = toRiyadh(now);
    final DateTime midnight = DateTime.utc(
      local.year,
      local.month,
      local.day,
    ).subtract(riyadhOffset);
    return switch (this) {
      EarningsRange.today => midnight,
      EarningsRange.week => midnight.subtract(const Duration(days: 6)),
      EarningsRange.month => midnight.subtract(const Duration(days: 29)),
    };
  }
}

/// Fees earned and cash held.
class EarningsController extends ChangeNotifier {
  EarningsController(this._drivers);

  final DriverRepository _drivers;

  AsyncValue<DriverEarnings> _earnings =
      const AsyncValue<DriverEarnings>.idle();
  AsyncValue<DriverEarnings> get earnings => _earnings;

  EarningsRange _range = EarningsRange.today;
  EarningsRange get range => _range;

  Future<void> load() async {
    _earnings = _earnings.toBusy();
    notifyListeners();
    await _read();
  }

  Future<void> refresh() => _read();

  Future<void> setRange(EarningsRange range) async {
    if (_range == range) return;
    _range = range;
    // Discarded rather than carried over: showing last week's total under a
    // heading that says "today" for the length of a request is worse than a
    // spinner.
    _earnings = const AsyncValue<DriverEarnings>.loading();
    notifyListeners();
    await _read();
  }

  void reset() {
    _earnings = const AsyncValue<DriverEarnings>.idle();
    _range = EarningsRange.today;
    notifyListeners();
  }

  Future<void> _read() async {
    try {
      _earnings = AsyncValue<DriverEarnings>.data(
        await _drivers.earnings(from: _range.startFrom(DateTime.now().toUtc())),
      );
    } on ApiException catch (error) {
      _earnings = AsyncValue<DriverEarnings>.failure(error);
    }
    notifyListeners();
  }
}
