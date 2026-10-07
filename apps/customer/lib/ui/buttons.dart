import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// A primary action that knows it is working.
///
/// The button disables itself for the duration of [onPressed] rather than
/// relying on the caller to flip a flag. Every "place order" pressed twice in
/// this app is one the caller forgot to guard, and the idempotency key only
/// saves the second tap if the first request has already been sent.
class AppButton extends StatefulWidget {
  const AppButton({
    required this.label,
    super.key,
    this.onPressed,
    this.icon,
    this.variant = AppButtonVariant.filled,
    this.expand = true,
  });

  final String label;
  final Future<void> Function()? onPressed;
  final IconData? icon;
  final AppButtonVariant variant;

  /// Full width by default: a primary action pinned to the bottom of a screen
  /// is the common case, and a half-width one is the exception worth stating.
  final bool expand;

  @override
  State<AppButton> createState() => _AppButtonState();
}

enum AppButtonVariant { filled, outlined, text, danger }

class _AppButtonState extends State<AppButton> {
  bool _busy = false;

  Future<void> _run() async {
    final Future<void> Function()? action = widget.onPressed;
    if (action == null || _busy) return;

    setState(() => _busy = true);
    try {
      await action();
    } finally {
      // The action may have navigated away, in which case this State is gone
      // and setState would throw on a widget that no longer has an element.
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final bool enabled = widget.onPressed != null && !_busy;
    final VoidCallback? onPressed = enabled ? _run : null;

    final Widget child = _busy
        ? SizedBox.square(
            dimension: 20,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color:
                  widget.variant == AppButtonVariant.filled ||
                      widget.variant == AppButtonVariant.danger
                  ? colors.onPrimary
                  : colors.primary,
            ),
          )
        : _label(context);

    final Widget button = switch (widget.variant) {
      AppButtonVariant.filled => FilledButton(
        onPressed: onPressed,
        child: child,
      ),
      AppButtonVariant.danger => FilledButton(
        onPressed: onPressed,
        style: FilledButton.styleFrom(
          backgroundColor: colors.error,
          foregroundColor: colors.onError,
          minimumSize: const Size.fromHeight(ControlHeight.md),
        ),
        child: child,
      ),
      AppButtonVariant.outlined => OutlinedButton(
        onPressed: onPressed,
        child: child,
      ),
      AppButtonVariant.text => TextButton(onPressed: onPressed, child: child),
    };

    return widget.expand
        ? SizedBox(width: double.infinity, child: button)
        : button;
  }

  Widget _label(BuildContext context) {
    final IconData? icon = widget.icon;
    if (icon == null) return Text(widget.label);

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Icon(icon, size: 18),
        const SizedBox(width: Space.sm),
        Flexible(child: Text(widget.label, overflow: TextOverflow.ellipsis)),
      ],
    );
  }
}
