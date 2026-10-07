import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../state/cart_controller.dart';
import '../theme/colors.dart';

/// The five destinations, and the frame that holds them.
///
/// A [StatefulShellRoute] rather than an [IndexedStack] of screens: each tab
/// keeps its own navigation stack, so a customer who opened a product from the
/// home tab, switched to orders and came back finds the product still there.
/// Collapsing that into one stack is what makes an app "forget" where you were.
class AppShell extends StatelessWidget {
  const AppShell({required this.navigationShell, super.key});

  final StatefulNavigationShell navigationShell;

  static const List<_Destination> _destinations = <_Destination>[
    _Destination('الرئيسية', Icons.home_outlined, Icons.home_rounded),
    _Destination(
      'التصنيفات',
      Icons.grid_view_outlined,
      Icons.grid_view_rounded,
    ),
    _Destination(
      'السلة',
      Icons.shopping_cart_outlined,
      Icons.shopping_cart_rounded,
    ),
    _Destination(
      'طلباتي',
      Icons.receipt_long_outlined,
      Icons.receipt_long_rounded,
    ),
    _Destination('حسابي', Icons.person_outline_rounded, Icons.person_rounded),
  ];

  /// Tapping the tab you are already on pops that branch to its root, which is
  /// the behaviour every tabbed app has trained people to expect.
  void _onTap(int index) => navigationShell.goBranch(
    index,
    initialLocation: index == navigationShell.currentIndex,
  );

  @override
  Widget build(BuildContext context) {
    final int cartCount = context.select<CartController, int>(
      (CartController cart) => cart.itemCount,
    );

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: _onTap,
        destinations: <Widget>[
          for (int i = 0; i < _destinations.length; i++)
            NavigationDestination(
              icon: _Icon(
                icon: _destinations[i].icon,
                // Only the cart carries a badge. A count on "orders" would be a
                // number nobody can act on.
                badge: i == 2 ? cartCount : 0,
              ),
              selectedIcon: _Icon(
                icon: _destinations[i].selectedIcon,
                badge: i == 2 ? cartCount : 0,
              ),
              label: _destinations[i].label,
            ),
        ],
      ),
    );
  }
}

class _Destination {
  const _Destination(this.label, this.icon, this.selectedIcon);

  final String label;
  final IconData icon;
  final IconData selectedIcon;
}

class _Icon extends StatelessWidget {
  const _Icon({required this.icon, required this.badge});

  final IconData icon;
  final int badge;

  @override
  Widget build(BuildContext context) {
    if (badge <= 0) return Icon(icon);

    return Badge.count(
      count: badge,
      backgroundColor: context.colors.error,
      textColor: context.colors.onError,
      child: Icon(icon),
    );
  }
}
