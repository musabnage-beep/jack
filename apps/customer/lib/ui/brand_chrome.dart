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
      backgroundColor: colors.primary,
      foregroundColor: colors.onPrimary,
      systemOverlayStyle: SystemUiOverlayStyle.light,
    );
  }
}
