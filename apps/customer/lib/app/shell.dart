import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../state/cart_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The five destinations, and the frame that holds them.
///
/// A [StatefulShellRoute] rather than an [IndexedStack] of screens: each tab
/// keeps its own navigation stack, so a customer who opened a product from the
/// home tab, switched to orders and came back finds the product still there.
/// Collapsing that into one stack is what makes an app "forget" where you were.
class AppShell extends StatelessWidget {
  const AppShell({required this.navigationShell, super.key});

  final StatefulNavigationShell navigationShell;

  /// The cart's slot. It is the only destination that carries a count, so the
  /// badge has to know which one it is.
  static const int cartIndex = 2;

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
      bottomNavigationBar: JackNavBar(
        currentIndex: navigationShell.currentIndex,
        cartCount: cartCount,
        onTap: _onTap,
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

const List<_Destination> _destinations = <_Destination>[
  _Destination('الرئيسية', Icons.home_outlined, Icons.home_rounded),
  _Destination('الأقسام', Icons.grid_view_outlined, Icons.grid_view_rounded),
  _Destination(
    'السلة',
    Icons.shopping_cart_outlined,
    Icons.shopping_cart_rounded,
  ),
  // A bag, not a receipt. The reference draws the fourth tab as the same tote
  // the brand mark is built from, which is also what the customer is tracking -
  // the shopping, not the paperwork about it.
  _Destination(
    'طلباتي',
    Icons.shopping_bag_outlined,
    Icons.shopping_bag_rounded,
  ),
  _Destination('حسابي', Icons.person_outline_rounded, Icons.person_rounded),
];

/// The bar: five tabs on one baseline, the selected one in purple.
///
/// The cart used to be lifted out of the row into a raised purple circle. The
/// reference pack has no such circle - it draws five equal destinations and
/// colours the current one - and the circle was costing more than it looked
/// like it was. It ate its own slot, so the bar was five columns with a hole in
/// the middle; it had no label where the other four did; and being the single
/// most prominent object on every screen in the app, it advertised the basket
/// above the shop.
///
/// Still hand-built rather than a Material [NavigationBar]: that widget draws a
/// pill behind the selected icon and gives no seam to remove it, and the pill
/// is the other thing the reference does not have.
class JackNavBar extends StatelessWidget {
  const JackNavBar({
    required this.currentIndex,
    required this.cartCount,
    required this.onTap,
    super.key,
  });

  static const double barHeight = 64;

  final int currentIndex;
  final int cartCount;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final double bottomInset = MediaQuery.viewPaddingOf(context).bottom;

    return Container(
      height: barHeight + bottomInset,
      padding: EdgeInsets.only(bottom: bottomInset),
      decoration: BoxDecoration(
        color: colors.surface,
        // No hairline. The reference separates the bar from the page with a
        // soft lift rather than a rule, and on this page tint a 1px border is
        // the heaviest horizontal line on the screen.
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: colors.overlay.withValues(alpha: 0.06),
            blurRadius: 16,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      // Laid out left-to-right even though the app is RTL, because that is the
      // order every screen of the reference draws: الرئيسية at the far left and
      // حسابي at the far right. The labels inside each tab are still Arabic and
      // still shape right-to-left; only the order of the five slots is pinned.
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Row(
          children: <Widget>[
            for (int i = 0; i < _destinations.length; i++)
              Expanded(
                child: _Tab(
                  destination: _destinations[i],
                  selected: i == currentIndex,
                  // Only the cart carries one. A count on "طلباتي" would be a
                  // number nobody can act on; a count on the basket is the one
                  // figure a shopper keeps glancing back at.
                  count: i == AppShell.cartIndex ? cartCount : 0,
                  onTap: () => onTap(i),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({
    required this.destination,
    required this.selected,
    required this.count,
    required this.onTap,
  });

  final _Destination destination;
  final bool selected;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final Color ink = selected ? colors.primary : colors.textTertiary;
    final Widget icon = Icon(
      selected ? destination.selectedIcon : destination.icon,
      size: 24,
      color: ink,
    );

    return Semantics(
      button: true,
      selected: selected,
      label: count > 0 ? '${destination.label}، $count' : destination.label,
      excludeSemantics: true,
      child: InkResponse(
        onTap: onTap,
        radius: 40,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: <Widget>[
            if (count > 0)
              Badge.count(
                count: count,
                backgroundColor: colors.error,
                textColor: colors.onError,
                child: icon,
              )
            else
              icon,
            const SizedBox(height: Space.xs),
            Text(
              destination.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: ink,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
