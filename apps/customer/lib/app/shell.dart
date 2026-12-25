import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../core/money.dart';
import '../state/branch_controller.dart';
import '../state/cart_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../ui/price_text.dart';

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
    // One `select` over a record rather than two: a record compares by value,
    // so the shell still rebuilds only when one of the two figures moves.
    final (int cartCount, int subtotal) = context
        .select<CartController, (int, int)>(
          (CartController cart) => (cart.itemCount, cart.value?.subtotal ?? 0),
        );

    // Null at branches that never deliver free, which is the signal to draw no
    // progress at all rather than a bar that can never fill.
    final int? freeDeliveryThreshold = context.select<BranchController, int?>(
      (BranchController branches) => branches.selected?.freeDeliveryThreshold,
    );

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          // Animated so the page above it is not snapped upward the instant the
          // first item goes in. Not a repeating animation, so it still settles
          // in a widget test.
          AnimatedSize(
            duration: const Duration(milliseconds: 180),
            curve: Curves.easeOut,
            alignment: Alignment.bottomCenter,
            child: cartCount > 0 && navigationShell.currentIndex != cartIndex
                ? _CartSummaryBar(
                    itemCount: cartCount,
                    subtotal: subtotal,
                    freeDeliveryThreshold: freeDeliveryThreshold,
                    onTap: () => _onTap(cartIndex),
                  )
                : const SizedBox(width: double.infinity),
          ),
          JackNavBar(
            currentIndex: navigationShell.currentIndex,
            cartCount: cartCount,
            onTap: _onTap,
          ),
        ],
      ),
    );
  }
}

/// The basket, kept in view wherever the customer wanders.
///
/// The badge on the cart tab says *how many*; it cannot say *how much*, and
/// "how much" is the figure that decides whether someone keeps shopping. This
/// is the one place the running total is visible without leaving the shelf.
///
/// Hidden on the cart tab itself, where it would point at the screen the
/// customer is already reading.
///
/// It also carries how far the basket is from free delivery, because that is a
/// figure which only changes anything while the customer is still on the shelf.
/// It used to be a line of prose on the cart screen - by which point the
/// decision to stop shopping has already been made, and going back for one more
/// item means leaving the screen they went there to finish.
class _CartSummaryBar extends StatelessWidget {
  const _CartSummaryBar({
    required this.itemCount,
    required this.subtotal,
    required this.freeDeliveryThreshold,
    required this.onTap,
  });

  final int itemCount;
  final int subtotal;

  /// Halalas, or null at a branch that never delivers free.
  final int? freeDeliveryThreshold;

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final int? threshold = freeDeliveryThreshold;
    final String? hint = threshold == null || threshold <= 0
        ? null
        : subtotal >= threshold
        ? 'التوصيل مجاني لهذا الطلب'
        : 'أضف ${formatMoney(threshold - subtotal)} لتحصل على توصيل مجاني';

    return Padding(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.sm,
        kScreenPadding,
        Space.sm,
      ),
      child: Semantics(
        button: true,
        label: hint == null
            ? 'عرض السلة، $itemCount صنف'
            : 'عرض السلة، $itemCount صنف. $hint',
        excludeSemantics: true,
        child: Material(
          color: colors.primary,
          borderRadius: Radii.fieldRadius,
          elevation: 3,
          shadowColor: colors.overlay.withValues(alpha: 0.35),
          child: InkWell(
            onTap: onTap,
            borderRadius: Radii.fieldRadius,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Space.md),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  SizedBox(
                    height: ControlHeight.md,
                    child: Row(
                      children: <Widget>[
                        Icon(
                          Icons.shopping_cart_rounded,
                          size: 20,
                          color: colors.onPrimary,
                        ),
                        const SizedBox(width: Space.sm),
                        Text(
                          '$itemCount',
                          style: text.labelLarge?.copyWith(
                            color: colors.onPrimary,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(width: Space.md),
                        Expanded(
                          child: PriceText(
                            subtotal,
                            style: text.titleSmall,
                            color: colors.onPrimary,
                          ),
                        ),
                        Text(
                          'عرض السلة',
                          style: text.labelLarge?.copyWith(
                            color: colors.onPrimary,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Icon(
                          Icons.chevron_left_rounded,
                          size: 20,
                          color: colors.onPrimary,
                        ),
                      ],
                    ),
                  ),
                  if (hint != null && threshold != null)
                    _FreeDeliveryProgress(
                      hint: hint,
                      value: (subtotal / threshold).clamp(0.0, 1.0),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// How close the basket is to free delivery, on the purple bar.
///
/// A bar rather than the sentence alone: "أضف 12.00 ر.س" is a number the
/// customer has to hold against a total they cannot see, while a track that is
/// four fifths full says the same thing at a glance. The words stay anyway -
/// colour and length are not information on their own, and the exact figure is
/// what decides which item goes in next.
///
/// Determinate, so there is no animation running underneath the shop. An
/// indeterminate [LinearProgressIndicator] never stops, and a widget test would
/// never settle.
class _FreeDeliveryProgress extends StatelessWidget {
  const _FreeDeliveryProgress({required this.hint, required this.value});

  final String hint;

  /// 0..1, already clamped: the basket can exceed the threshold.
  final double value;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            hint,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(
              context,
            ).textTheme.labelSmall?.copyWith(color: colors.onPrimary),
          ),
          const SizedBox(height: Space.xs),
          ClipRRect(
            borderRadius: BorderRadius.circular(Radii.pill),
            child: LinearProgressIndicator(
              value: value,
              minHeight: 4,
              // Both ends of the track are the bar's own white at two
              // opacities. Any other hue here would be a colour the brand does
              // not have, on the one surface that is nothing but brand.
              backgroundColor: colors.onPrimary.withValues(alpha: 0.28),
              valueColor: AlwaysStoppedAnimation<Color>(colors.onPrimary),
            ),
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
