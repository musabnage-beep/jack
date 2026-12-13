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

  /// Which destination is drawn as the raised circle. It is the middle of five
  /// so that the circle lands on the bar's centre line; naming it keeps the
  /// three places that depend on that from disagreeing.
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
  _Destination(
    'طلباتي',
    Icons.receipt_long_outlined,
    Icons.receipt_long_rounded,
  ),
  _Destination('حسابي', Icons.person_outline_rounded, Icons.person_rounded),
];

/// The bar: four flat tabs with the cart lifted out of the row into a circle.
///
/// Hand-built rather than a Material [NavigationBar] because that widget lays
/// every destination out on one baseline and offers no seam for a taller one.
/// The circle is drawn in a [Stack] that overhangs the bar's top edge by half
/// its own height, which is also why the whole widget is taller than the bar.
class JackNavBar extends StatelessWidget {
  const JackNavBar({
    required this.currentIndex,
    required this.cartCount,
    required this.onTap,
    super.key,
  });

  static const double barHeight = 64;
  static const double cartDiameter = 56;

  final int currentIndex;
  final int cartCount;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final double bottomInset = MediaQuery.viewPaddingOf(context).bottom;
    const double overhang = cartDiameter / 2;

    return SizedBox(
      height: barHeight + overhang + bottomInset,
      child: Stack(
        // The circle is deliberately painted outside this box.
        clipBehavior: Clip.none,
        children: <Widget>[
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: barHeight + bottomInset,
            child: Container(
              padding: EdgeInsets.only(bottom: bottomInset),
              decoration: BoxDecoration(
                color: colors.surface,
                border: Border(top: BorderSide(color: colors.border)),
              ),
              child: Row(
                children: <Widget>[
                  for (int i = 0; i < _destinations.length; i++)
                    Expanded(
                      // The cart's slot is left empty here and filled by the
                      // circle above, so the other four still divide the bar
                      // into equal fifths and stay where the eye expects them.
                      child: i == AppShell.cartIndex
                          ? const SizedBox.shrink()
                          : _FlatTab(
                              destination: _destinations[i],
                              selected: i == currentIndex,
                              onTap: () => onTap(i),
                            ),
                    ),
                ],
              ),
            ),
          ),
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            height: cartDiameter,
            child: Center(
              child: _CartButton(
                destination: _destinations[AppShell.cartIndex],
                selected: currentIndex == AppShell.cartIndex,
                count: cartCount,
                onTap: () => onTap(AppShell.cartIndex),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FlatTab extends StatelessWidget {
  const _FlatTab({
    required this.destination,
    required this.selected,
    required this.onTap,
  });

  final _Destination destination;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final Color ink = selected ? colors.primary : colors.textTertiary;

    return Semantics(
      button: true,
      selected: selected,
      label: destination.label,
      excludeSemantics: true,
      child: InkResponse(
        onTap: onTap,
        radius: 40,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: <Widget>[
            Icon(
              selected ? destination.selectedIcon : destination.icon,
              size: 24,
              color: ink,
            ),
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

/// The cart, raised out of the row.
///
/// It carries the only badge in the bar. A count on "طلباتي" would be a number
/// nobody can act on; a count on the cart is the one figure a shopper keeps
/// glancing back at.
///
/// There is no label under it - the reference design has none, and the circle
/// is already the only shape of its kind on the screen. The word is spoken
/// instead: the semantics label names the tab and reads the count out, which is
/// more than the printed version would have given anyone.
class _CartButton extends StatelessWidget {
  const _CartButton({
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

    return Semantics(
      button: true,
      selected: selected,
      label: count > 0
          ? '${destination.label}، $count'
          : '${destination.label}، فارغة',
      excludeSemantics: true,
      child: Material(
        color: colors.primary,
        shape: CircleBorder(
          // A ring in the *bar's* colour, so the circle reads as sitting on top
          // of the bar rather than punched through it. Not the page colour: the
          // page is a soft tint and the bar is white, and the half of the circle
          // that matters for this illusion is the half over the bar.
          side: BorderSide(color: colors.surface, width: 4),
        ),
        elevation: 6,
        shadowColor: colors.primary.withValues(alpha: 0.5),
        child: InkWell(
          onTap: onTap,
          customBorder: const CircleBorder(),
          child: SizedBox.square(
            dimension: JackNavBar.cartDiameter,
            child: Center(
              child: count > 0
                  ? Badge.count(
                      count: count,
                      backgroundColor: colors.error,
                      textColor: colors.onError,
                      child: Icon(
                        destination.selectedIcon,
                        size: 26,
                        color: colors.onPrimary,
                      ),
                    )
                  : Icon(
                      destination.selectedIcon,
                      size: 26,
                      color: colors.onPrimary,
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
