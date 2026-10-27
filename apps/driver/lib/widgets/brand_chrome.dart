import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// The Jack Market lockup, as the reference designs draw it: the Arabic
/// wordmark with the green cart mark beside it, the Latin transliteration
/// underneath, and the tagline below that.
///
/// Drawn rather than shipped as an image. The app has no asset bundle, and a
/// lockup made of text and an icon re-flows with the driver's text scale and
/// recolours with the theme, which a flattened PNG of the same thing does not.
class BrandLockup extends StatelessWidget {
  const BrandLockup({this.showTagline = true, super.key});

  /// "معك .. يصل أكثر". Shown on the sign-in screen, where there is room for
  /// it, and suppressed anywhere the lockup is only there to identify the app.
  final bool showTagline;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      children: <Widget>[
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: <Widget>[
            Text(
              'جاك ماركت',
              style: text.headlineSmall?.copyWith(color: c.textPrimary),
            ),
            const SizedBox(width: Space.sm),
            Icon(Icons.shopping_cart_rounded, size: 30, color: c.primary),
          ],
        ),
        const SizedBox(height: Space.xxs),
        Text(
          'JAK MARKET',
          // The Latin line is a logotype, not a sentence: it reads left to
          // right even though the screen around it does not.
          textDirection: TextDirection.ltr,
          style: text.titleMedium?.copyWith(
            color: c.textPrimary,
            letterSpacing: 3,
          ),
        ),
        if (showTagline) ...<Widget>[
          const SizedBox(height: Space.md),
          Text(
            'معك .. يصل أكثر',
            style: text.titleSmall?.copyWith(color: c.primary),
          ),
        ],
      ],
    );
  }
}

/// The filled green app bar worn by screens a driver pushed into.
///
/// An order, the map, a delivered receipt: one job, with a back arrow that
/// means something. The tab roots keep the light bar, so the green is a signal
/// about depth rather than decoration applied everywhere.
///
/// The status bar icons are forced light. Android picks them from the window
/// rather than from the bar underneath, so without this the clock goes dark
/// grey on dark green at the top of every one of these screens.
class BrandAppBar extends StatelessWidget implements PreferredSizeWidget {
  const BrandAppBar({
    required this.title,
    this.subtitle,
    this.actions,
    this.leading,
    super.key,
  });

  final String title;

  /// The order number, usually. Small, under the title, in the dimmed white.
  final String? subtitle;

  final List<Widget>? actions;
  final Widget? leading;

  @override
  Size get preferredSize =>
      Size.fromHeight(subtitle == null ? kToolbarHeight : kToolbarHeight + 14);

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return AppBar(
      backgroundColor: c.brandHeader,
      foregroundColor: c.onBrandHeader,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: true,
      toolbarHeight: preferredSize.height,
      leading: leading,
      actions: actions,
      systemOverlayStyle: SystemUiOverlayStyle.light.copyWith(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
      ),
      iconTheme: IconThemeData(color: c.onBrandHeader),
      // The bar is a fixed height - [preferredSize] has no context to measure a
      // scale factor from - so the two lines inside it are clamped tighter than
      // the 1.6x the body honours. At 1.6x the title and the order number
      // together are taller than the bar, and what overflows is the number the
      // driver reads out to the packer.
      title: MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.3,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Text(
              title,
              style: text.titleLarge?.copyWith(color: c.onBrandHeader),
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            if (subtitle != null)
              Text(
                subtitle!,
                style: text.labelSmall?.copyWith(
                  color: c.onBrandHeaderMuted,
                  fontFeatures: tabularFigures,
                ),
                textAlign: TextAlign.center,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
          ],
        ),
      ),
    );
  }
}

/// The four tabs: الرئيسية / الطلبات / المستحقات / حسابي.
///
/// Text scaling is clamped tighter here than the 1.6x the body honours. The bar
/// is a fixed height by four equal destinations, so it can grow in neither
/// direction: at full scale "المستحقات" is clipped on both the side and the
/// baseline, and a driver cannot read the tab they are looking for.
class DriverTabBar extends StatelessWidget {
  const DriverTabBar({
    required this.selectedIndex,
    required this.onSelected,
    super.key,
  });

  final int selectedIndex;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) => MediaQuery.withClampedTextScaling(
    maxScaleFactor: 1.2,
    child: NavigationBar(
      selectedIndex: selectedIndex,
      onDestinationSelected: onSelected,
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

/// The filled green panel at the top of the home and account screens.
///
/// It runs behind the status bar and ends in a curve the white content sits
/// over, which is what makes the screen read as one surface rather than as a
/// coloured strip with a list stapled underneath.
class BrandBanner extends StatelessWidget {
  const BrandBanner({required this.child, this.padding, super.key});

  final Widget child;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light.copyWith(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
      ),
      child: Container(
        width: double.infinity,
        decoration: BoxDecoration(
          color: c.brandHeader,
          borderRadius: const BorderRadius.vertical(
            bottom: Radius.circular(Radii.xl2),
          ),
        ),
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding:
                padding ??
                const EdgeInsets.fromLTRB(
                  kScreenPadding,
                  Space.md,
                  kScreenPadding,
                  Space.xl,
                ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// The driver's initial in a circle, for where the references show a photo.
///
/// There is no avatar on [DriverProfile] and inventing one - a stock portrait,
/// a generated face - would put a stranger's picture on a driver's own account
/// screen. An initial is the honest version of the same shape.
class DriverAvatar extends StatelessWidget {
  const DriverAvatar({required this.name, this.radius = 24, super.key});

  final String name;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final String trimmed = name.trim();
    final String initial = trimmed.isEmpty
        ? '؟'
        : String.fromCharCodes(trimmed.runes.take(1));

    return CircleAvatar(
      radius: radius,
      backgroundColor: c.onBrandHeader.withValues(alpha: 0.18),
      child: Text(
        initial,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          color: c.onBrandHeader,
          fontSize: radius * 0.8,
        ),
      ),
    );
  }
}
