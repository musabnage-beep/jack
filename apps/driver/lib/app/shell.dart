import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../state/earnings_controller.dart';
import '../state/orders_controller.dart';
import '../state/shift_controller.dart';

/// The four tabs, and the app's lifecycle.
///
/// The polling and the heartbeat are started here rather than on the home screen
/// because they belong to the session, not to a tab: a driver reading their
/// earnings is still on shift, and a new assignment must still arrive.
///
/// Both stop when the app goes to the background. That is a battery decision and
/// explicitly *not* an availability one - `stopHeartbeat` writes nothing, tells
/// the server nothing, and leaves the driver exactly as online as they were.
class DriverShell extends StatefulWidget {
  const DriverShell({required this.shell, super.key});

  final StatefulNavigationShell shell;

  @override
  State<DriverShell> createState() => _DriverShellState();
}

class _DriverShellState extends State<DriverShell> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => _resume());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    switch (state) {
      case AppLifecycleState.resumed:
        _resume();
      case AppLifecycleState.paused:
      case AppLifecycleState.detached:
      case AppLifecycleState.hidden:
        _pause();
      case AppLifecycleState.inactive:
        // A notification shade pulled halfway down is not backgrounding.
        break;
    }
  }

  void _resume() {
    if (!mounted) return;
    final ShiftController shift = context.read<ShiftController>();
    final OrdersController orders = context.read<OrdersController>();

    // Read before polling, so a driver who reopens the app sees the truth
    // immediately rather than after up to thirty seconds of the last state.
    unawaited(shift.refresh());
    unawaited(orders.refreshActive());
    shift.startHeartbeat();
    orders.startPolling();
  }

  void _pause() {
    if (!mounted) return;
    context.read<ShiftController>().stopHeartbeat();
    context.read<OrdersController>().stopPolling();
  }

  void _onTap(int index) {
    // Tapping the tab you are already on pops its stack back to the root, which
    // is the gesture everyone already expects from a bottom bar.
    widget.shell.goBranch(
      index,
      initialLocation: index == widget.shell.currentIndex,
    );

    // Each tab owns a read it should not perform until it is looked at.
    switch (index) {
      case 1:
        unawaited(context.read<OrdersController>().loadHistory());
      case 2:
        unawaited(context.read<EarningsController>().load());
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: widget.shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: widget.shell.currentIndex,
        onDestinationSelected: _onTap,
        destinations: const <NavigationDestination>[
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home_rounded),
            label: 'الرئيسية',
          ),
          NavigationDestination(
            icon: Icon(Icons.receipt_long_outlined),
            selectedIcon: Icon(Icons.receipt_long_rounded),
            label: 'الطلبات',
          ),
          NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: Icon(Icons.account_balance_wallet_rounded),
            label: 'المستحقات',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline_rounded),
            selectedIcon: Icon(Icons.person_rounded),
            label: 'حسابي',
          ),
        ],
      ),
    );
  }
}
