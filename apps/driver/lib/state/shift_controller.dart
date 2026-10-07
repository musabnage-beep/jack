import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/config/env.dart';
import '../data/driver_repository.dart';
import '../models/driver_profile.dart';
import '../models/enums.dart';
import 'async_value.dart';

/// The driver's profile and shift.
///
/// The rule this class exists to respect is that it owns *no* opinion about
/// availability. [profile] is whatever the server last said, [goOnline] and
/// [goOffline] send an intent and adopt the answer, and there is no setter, no
/// optimistic update and no local override anywhere in the file.
///
/// That restraint is what makes the brief's requirement true in practice: losing
/// the network cannot take a driver off shift, because nothing here is capable
/// of writing `offline` on its own.
class ShiftController extends ChangeNotifier {
  ShiftController(this._drivers);

  final DriverRepository _drivers;

  AsyncValue<DriverProfile> _profile = const AsyncValue<DriverProfile>.idle();
  AsyncValue<DriverProfile> get profile => _profile;

  DriverProfile? get driver => _profile.valueOrNull;
  DriverAvailability get availability =>
      driver?.availability ?? DriverAvailability.offline;

  /// True while a shift change is in flight, so the switch can be disabled
  /// rather than letting two taps race each other.
  bool _changing = false;
  bool get isChangingShift => _changing;

  /// The last shift change the server refused. `DRIVER_ON_ACTIVE_DELIVERY` is
  /// the one worth reading: a driver carrying an order cannot simply disappear.
  ApiException? _shiftError;
  ApiException? get shiftError => _shiftError;

  Timer? _heartbeat;

  Future<void> load() async {
    _profile = _profile.toBusy();
    notifyListeners();
    await _read(() => _drivers.profile());
  }

  Future<void> refresh() => _read(() => _drivers.profile());

  Future<void> goOnline() => _changeShift(DriverShiftAction.goOnline);
  Future<void> goOffline() => _changeShift(DriverShiftAction.goOffline);

  void clearShiftError() {
    if (_shiftError == null) return;
    _shiftError = null;
    notifyListeners();
  }

  /// Starts telling the server this app is still running.
  ///
  /// The beat carries no state and cannot change availability - it writes
  /// `lastActiveAt` and nothing else. A dispatcher reads that column as evidence
  /// when deciding who gets the next order; no code path anywhere turns it into
  /// a verdict, so a tunnel costs a driver nothing.
  ///
  /// The reply is the full profile, which is also how the app notices that an
  /// administrator changed something while the screen sat idle.
  void startHeartbeat() {
    _heartbeat?.cancel();
    _heartbeat = Timer.periodic(
      Env.heartbeatInterval,
      (Timer _) => unawaited(_beat()),
    );
  }

  void stopHeartbeat() {
    _heartbeat?.cancel();
    _heartbeat = null;
  }

  /// Clears everything on sign-out. A stale profile surviving into the next
  /// driver's session on a shared handset would be the worst kind of bug.
  void reset() {
    stopHeartbeat();
    _profile = const AsyncValue<DriverProfile>.idle();
    _shiftError = null;
    _changing = false;
    notifyListeners();
  }

  Future<void> _beat() async {
    try {
      _profile = AsyncValue<DriverProfile>.data(await _drivers.heartbeat());
      notifyListeners();
    } on ApiException {
      // A missed beat is not an error a driver needs to see, and it is not a
      // reason to change anything on screen. The next one is three minutes away.
    }
  }

  Future<void> _changeShift(DriverShiftAction action) async {
    if (_changing) return;
    _changing = true;
    _shiftError = null;
    notifyListeners();

    try {
      _profile = AsyncValue<DriverProfile>.data(
        await _drivers.changeShift(action),
      );
    } on ApiException catch (error) {
      _shiftError = error;
    } finally {
      _changing = false;
      notifyListeners();
    }
  }

  Future<void> _read(Future<DriverProfile> Function() fetch) async {
    try {
      _profile = AsyncValue<DriverProfile>.data(await fetch());
    } on ApiException catch (error) {
      // A failed refresh must not discard a profile that is already on screen.
      // The driver's shift did not end because one poll timed out.
      _profile = _profile.hasValue
          ? AsyncValue<DriverProfile>.data(_profile.valueOrNull!)
          : AsyncValue<DriverProfile>.failure(error);
    }
    notifyListeners();
  }

  @override
  void dispose() {
    stopHeartbeat();
    super.dispose();
  }
}
