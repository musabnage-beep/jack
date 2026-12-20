import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The purple app bar the reference designs put over the shop front and the
/// account screen.
///
/// One widget rather than the same four overrides written twice, because of the
/// fifth thing it sets. The app's default bar is white, so the theme asks the
/// platform for *dark* status-bar icons; on a purple bar those icons are nearly
/// invisible, and an unreadable clock on two screens out of fifteen is exactly
/// the kind of defect that ships.
class BrandAppBar extends StatelessWidget implements PreferredSizeWidget {
  const BrandAppBar({
    required this.title,
    this.actions,
    this.bottom,
    super.key,
  });

  final Widget title;
  final List<Widget>? actions;

  /// Drawn on the purple, beneath the title row. The shop front puts its search
  /// field here so the field sits *inside* the brand block, which is what makes
  /// the whole top of the reference design read as one coloured header rather
  /// than a bar with a control parked under it.
  final PreferredSizeWidget? bottom;

  @override
  Size get preferredSize =>
      Size.fromHeight(kToolbarHeight + (bottom?.preferredSize.height ?? 0));

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return AppBar(
      title: title,
      actions: actions,
      bottom: bottom,
      // Leading-aligned, unlike the app's centred default: the title here is a
      // control the customer presses, and a centred button reads as a heading.
      centerTitle: false,
      titleSpacing: kScreenPadding,
      // The fill is in [flexibleSpace] so it can be a gradient; a flat purple
      // block is the one part of the chrome that still looked printed rather
      // than designed, and this is the same ramp the offers card and the splash
      // already use, so the header now matches what the customer saw on launch.
      //
      // A [Container] rather than a [DecoratedBox]: given no child the former
      // expands to fill the constraints it is handed and the latter collapses
      // to nothing, so a `DecoratedBox` paints a gradient zero pixels tall and
      // the header comes out the colour of the page behind it.
      backgroundColor: Colors.transparent,
      flexibleSpace: Container(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: AlignmentDirectional.topStart,
            end: AlignmentDirectional.bottomEnd,
            colors: <Color>[colors.primary, colors.secondary],
          ),
        ),
      ),
      foregroundColor: colors.onPrimary,
      systemOverlayStyle: SystemUiOverlayStyle.light,
    );
  }
}

/// The light header the reference designs put over the shop front and the aisle
/// map: the store you are shopping, on the page's own tint.
///
/// Not [BrandAppBar]. Those two screens are walls of produce photography, and a
/// purple slab above them reads as a second brand competing with the shelves;
/// the references draw the brand here as a single purple pin instead. The
/// account screen keeps the purple bar, because it has no photographs in it and
/// the identity block underneath needs something to grow out of.
///
/// Flat against the body with no fill of its own, so the header and the first
/// inch of the page are one surface - which is what stops the search field
/// below from looking parked under a bar.
class JackLocationBar extends StatelessWidget implements PreferredSizeWidget {
  const JackLocationBar({
    required this.label,
    required this.onTap,
    super.key,
    this.actions,
    this.bottom,
  });

  /// Which store is answering. Null is not a state here - the caller passes
  /// "اختر الفرع" - because a header that disappears when nothing is selected
  /// takes the control for selecting it away too.
  final String label;
  final VoidCallback onTap;
  final List<Widget>? actions;
  final PreferredSizeWidget? bottom;

  @override
  Size get preferredSize =>
      Size.fromHeight(kToolbarHeight + (bottom?.preferredSize.height ?? 0));

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    // Left-to-right, deliberately, in an app that is otherwise right-to-left.
    // Every screen of the reference puts the store selector hard against the
    // *left* edge and the single action against the right, and it does so
    // consistently enough across four screenshots to be the design rather than
    // an export accident. Only the order of the two slots is pinned; the label
    // inside is Arabic and still shapes right-to-left.
    //
    // `bottom` is outside the override on purpose - the search field under this
    // bar is full-width and reads right-to-left like the rest of the page.
    return Directionality(
      textDirection: TextDirection.ltr,
      child: AppBar(
        backgroundColor: colors.backgroundSoft,
        foregroundColor: colors.textPrimary,
        centerTitle: false,
        titleSpacing: kScreenPadding,
        systemOverlayStyle: Theme.of(context).brightness == Brightness.light
            ? SystemUiOverlayStyle.dark
            : SystemUiOverlayStyle.light,
        actions: actions,
        bottom: bottom,
        title: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(Radii.md),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: Space.xs),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Icon(
                  Icons.location_on_rounded,
                  size: 20,
                  color: colors.primary,
                ),
                const SizedBox(width: Space.xs),
                Flexible(
                  child: Text(
                    label,
                    style: text.titleSmall,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                Icon(
                  Icons.expand_more_rounded,
                  size: 20,
                  color: colors.textSecondary,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
