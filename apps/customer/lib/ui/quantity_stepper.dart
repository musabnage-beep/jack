import 'package:flutter/material.dart';

import '../core/labels.dart';
import '../core/money.dart';
import '../models/enums.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// The − / quantity / + control.
///
/// Two things it deliberately does not do:
///
/// - It does not maintain its own count. The server owns the cart, and a local
///   counter that "wins" would show a quantity the shelf never agreed to. The
///   number displayed is whatever the last cart response said.
/// - It does not decide what "one less" means. A product sold by weight steps by
///   `stepQuantity` (0.25 kg, say), and hard-coding 1 here would put a quarter
///   kilo of tomatoes and one whole watermelon behind the same button.
///
/// [busy] disables both ends while a mutation is in flight, because two taps in
/// flight at once is how a quantity ends up at 3 when the customer pressed + twice
/// from 1.
class QuantityStepper extends StatelessWidget {
  const QuantityStepper({
    required this.quantity,
    required this.onChanged,
    super.key,
    this.step = 1,
    this.unit = ProductUnit.piece,
    this.max = 99,
    this.busy = false,
    this.compact = false,
  });

  final int quantity;
  final void Function(int quantity) onChanged;
  final double step;
  final ProductUnit unit;
  final int max;
  final bool busy;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final double height = compact ? ControlHeight.sm : ControlHeight.md;
    final bool canDecrease = !busy && quantity > 0;
    final bool canIncrease = !busy && quantity < max;

    return Container(
      height: height,
      // A rounded rectangle on a flat grey fill, which is how the reference
      // draws it - not a bordered pill. The border was a second edge on a
      // control that already has one in its fill, and inside a white card it
      // read as a form field rather than as two buttons around a number.
      decoration: BoxDecoration(
        color: colors.surfaceMuted,
        borderRadius: BorderRadius.circular(Radii.md),
      ),
      // Minus at the left and plus at the right, pinned, in an app that is
      // otherwise right-to-left. That is how the reference draws it, and it is
      // also the arrangement every stepper a customer has ever used has: the
      // two ends of this control mean "less" and "more", which is a number line
      // and not a sentence, and a number line does not mirror. Left alone the
      // page's direction put the delete button where the + belonged, which is
      // the worst possible pair of buttons to swap.
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            _Step(
              // Reaching zero removes the line, which is the server's contract
              // for `setQuantity` - so there is no separate delete button to
              // fall out of sync with this one.
              icon: quantity <= 1 ? Icons.delete_outline_rounded : Icons.remove,
              enabled: canDecrease,
              height: height,
              onTap: () => onChanged(quantity - 1),
              semanticLabel: quantity <= 1 ? 'إزالة المنتج' : 'إنقاص الكمية',
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 44),
              child: Center(
                child: busy
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(
                        _display,
                        textAlign: TextAlign.center,
                        // The label itself still reads right-to-left: it is
                        // "2 كجم", a number and an Arabic unit, and in a
                        // left-to-right paragraph the two swap places.
                        textDirection: TextDirection.rtl,
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          fontFeatures: tabularFigures,
                        ),
                      ),
              ),
            ),
            _Step(
              icon: Icons.add,
              enabled: canIncrease,
              height: height,
              onTap: () => onChanged(quantity + 1),
              semanticLabel: 'زيادة الكمية',
            ),
          ],
        ),
      ),
    );
  }

  /// Pieces read as a bare number; anything measured reads with its unit, so
  /// "2" and "2 كجم" are never confused for one another in the same list.
  String get _display {
    if (unit == ProductUnit.piece) return formatQuantity(quantity);
    return '${formatQuantity(quantity * step)} ${unit.label}';
  }
}

class _Step extends StatelessWidget {
  const _Step({
    required this.icon,
    required this.enabled,
    required this.height,
    required this.onTap,
    required this.semanticLabel,
  });

  final IconData icon;
  final bool enabled;
  final double height;
  final VoidCallback onTap;
  final String semanticLabel;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    return Semantics(
      button: true,
      enabled: enabled,
      label: semanticLabel,
      child: InkResponse(
        onTap: enabled ? onTap : null,
        radius: height / 2,
        child: SizedBox(
          width: height,
          height: height,
          child: Icon(
            icon,
            size: 18,
            color: enabled ? colors.primary : colors.textDisabled,
          ),
        ),
      ),
    );
  }
}
