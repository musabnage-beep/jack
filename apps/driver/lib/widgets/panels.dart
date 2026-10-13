import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// A white card on the soft grey page.
///
/// Every grouped block in the app is one of these, so the eye learns one shape
/// and stops re-reading the layout on each screen.
class SectionCard extends StatelessWidget {
  const SectionCard({
    required this.child,
    this.title,
    this.trailing,
    this.padding = const EdgeInsets.all(Space.lg),
    super.key,
  });

  final Widget child;
  final String? title;
  final Widget? trailing;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: Radii.cardRadius,
        border: Border.all(color: c.border),
      ),
      padding: padding,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          if (title != null) ...<Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    title!,
                    style: Theme.of(context).textTheme.titleSmall,
                  ),
                ),
                ?trailing,
              ],
            ),
            const SizedBox(height: Space.md),
          ],
          child,
        ],
      ),
    );
  }
}

/// A labelled fact with an icon: the branch, the customer, the address.
///
/// [trailing] is where a call button goes. It is a separate tap target from the
/// row itself so that reading an address and dialling a stranger are never one
/// gesture apart.
class InfoRow extends StatelessWidget {
  const InfoRow({
    required this.icon,
    required this.label,
    required this.value,
    this.secondary,
    this.trailing,
    this.tinted = false,
    super.key,
  });

  final IconData icon;
  final String label;
  final String value;
  final String? secondary;
  final Widget? trailing;

  /// Draws the icon on the brand's soft green instead of plain grey. Used for
  /// the branch, which is the one row that is Jack rather than the customer.
  final bool tinted;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(
            color: tinted ? c.primarySurface : c.surfaceMuted,
            borderRadius: BorderRadius.circular(Radii.md),
          ),
          child: Icon(
            icon,
            size: 20,
            color: tinted ? c.onPrimarySurface : c.textSecondary,
          ),
        ),
        const SizedBox(width: Space.md),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                label,
                style: text.labelSmall?.copyWith(color: c.textTertiary),
              ),
              const SizedBox(height: Space.xxs),
              Text(value, style: text.titleSmall),
              if (secondary != null) ...<Widget>[
                const SizedBox(height: Space.xxs),
                Text(
                  secondary!,
                  style: text.bodySmall?.copyWith(color: c.textSecondary),
                ),
              ],
            ],
          ),
        ),
        if (trailing != null) ...<Widget>[
          const SizedBox(width: Space.sm),
          trailing!,
        ],
      ],
    );
  }
}

/// One number with its name under it, as a card.
///
/// The number leads and the label follows, because the figure is what a driver
/// opened the screen for and the word only tells them which figure it is.
class StatTile extends StatelessWidget {
  const StatTile({
    required this.icon,
    required this.value,
    required this.label,
    this.tone,
    super.key,
  });

  final IconData icon;
  final String value;
  final String label;

  /// Overrides the icon colour. Default is the brand green.
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Color accent = tone ?? c.primary;

    return Container(
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: Radii.cardRadius,
        border: Border.all(color: c.border),
      ),
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.lg,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Icon(icon, size: 22, color: accent),
          const SizedBox(height: Space.sm),
          FittedBox(
            child: Text(
              value,
              style: text.titleLarge?.copyWith(
                fontWeight: FontWeight.w700,
                fontFeatures: tabularFigures,
              ),
            ),
          ),
          const SizedBox(height: Space.xxs),
          Text(
            label,
            style: text.labelSmall?.copyWith(color: c.textSecondary),
            textAlign: TextAlign.center,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}

/// A name on one side and a figure on the other, for the earnings breakdown.
class MetricRow extends StatelessWidget {
  const MetricRow({
    required this.label,
    required this.value,
    this.icon,
    this.emphasised = false,
    super.key,
  });

  final String label;
  final String value;
  final IconData? icon;
  final bool emphasised;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: Space.md),
      child: Row(
        children: <Widget>[
          if (icon != null) ...<Widget>[
            Icon(icon, size: 18, color: c.textTertiary),
            const SizedBox(width: Space.sm),
          ],
          Expanded(
            child: Text(
              label,
              style: emphasised
                  ? text.titleSmall
                  : text.bodyMedium?.copyWith(color: c.textSecondary),
            ),
          ),
          Text(
            value,
            style: (emphasised ? text.titleSmall : text.bodyMedium)?.copyWith(
              fontWeight: FontWeight.w700,
              fontFeatures: tabularFigures,
            ),
          ),
        ],
      ),
    );
  }
}

/// The filled pill that الطلبات and المستحقات switch with.
///
/// A segmented button rather than a tab underline. It is pressed with a thumb at
/// arm's length on a handlebar mount, where a two-pixel indicator under a word is
/// not something anybody can see.
///
/// Text scaling is clamped here and nowhere else below the app bar. The control
/// divides its width equally between the segments and can neither wrap nor
/// scroll, so at the 1.6x the rest of the app honours "هذا الأسبوع" overruns its
/// third of a 320dp screen. One step smaller keeps all three labels whole, which
/// is worth more to a driver than ellipsising one of them to "هذا الأس…" - and
/// the ellipsis stays as the backstop for a narrower handset still.
class PillSwitch<T extends Object> extends StatelessWidget {
  const PillSwitch({
    required this.values,
    required this.selected,
    required this.labelOf,
    required this.onChanged,
    super.key,
  });

  final List<T> values;
  final T selected;
  final String Function(T value) labelOf;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      padding: const EdgeInsets.all(Space.xxs),
      decoration: BoxDecoration(
        color: c.surfaceMuted,
        borderRadius: BorderRadius.circular(Radii.md),
      ),
      child: MediaQuery.withClampedTextScaling(
        maxScaleFactor: 1.2,
        child: SegmentedButton<T>(
          segments: <ButtonSegment<T>>[
            for (final T value in values)
              ButtonSegment<T>(
                value: value,
                label: Text(
                  labelOf(value),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
          selected: <T>{selected},
          showSelectedIcon: false,
          onSelectionChanged: (Set<T> selection) => onChanged(selection.first),
        ),
      ),
    );
  }
}

/// A tappable row with an icon and a chevron, for the account screen.
///
/// The chevron is [Icons.chevron_left] rather than `chevron_right`: under RTL
/// "forward" points left, and a row that points the wrong way reads as "go
/// back" to the person using it.
class NavRow extends StatelessWidget {
  const NavRow({
    required this.icon,
    required this.label,
    this.onTap,
    this.danger = false,
    this.trailing,
    super.key,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final bool danger;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final Color tint = danger ? c.error : c.textSecondary;

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(Radii.md),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: Space.lg,
          vertical: Space.md,
        ),
        child: Row(
          children: <Widget>[
            Icon(icon, size: 22, color: tint),
            const SizedBox(width: Space.md),
            Expanded(
              child: Text(
                label,
                style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  color: danger ? c.error : c.textPrimary,
                ),
              ),
            ),
            ?trailing,
            if (onTap != null && trailing == null)
              Icon(Icons.chevron_left_rounded, size: 22, color: c.textTertiary),
          ],
        ),
      ),
    );
  }
}
