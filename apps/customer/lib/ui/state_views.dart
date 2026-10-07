import 'package:flutter/material.dart';

import '../core/api/api_exception.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// The centred spinner. Deliberately plain: a branded animation on every list
/// makes a fast connection feel slower than it is.
class AppLoadingView extends StatelessWidget {
  const AppLoadingView({super.key, this.message});

  final String? message;

  @override
  Widget build(BuildContext context) {
    final String? note = message;
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          const SizedBox.square(
            dimension: 28,
            child: CircularProgressIndicator(strokeWidth: 2.5),
          ),
          if (note != null) ...<Widget>[
            const SizedBox(height: Space.lg),
            Text(
              note,
              style: Theme.of(context).textTheme.bodySmall,
              textAlign: TextAlign.center,
            ),
          ],
        ],
      ),
    );
  }
}

/// A failure the customer can act on.
///
/// The retry button is shown only when retrying could plausibly help. Offering
/// "try again" for a 404 or a coverage refusal teaches people that the button
/// does nothing, and then they stop pressing it when it would have worked.
class AppErrorView extends StatelessWidget {
  const AppErrorView({
    required this.error,
    super.key,
    this.onRetry,
    this.compact = false,
  });

  final ApiException error;
  final Future<void> Function()? onRetry;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool canRetry =
        onRetry != null && (error.isRetryable || error.isNetwork);

    return Padding(
      padding: const EdgeInsets.all(Space.xl2),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: <Widget>[
          if (!compact)
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(
                color: colors.errorSurface,
                shape: BoxShape.circle,
              ),
              child: Icon(
                error.isNetwork ? Icons.wifi_off_rounded : Icons.error_outline,
                color: colors.error,
                size: 30,
              ),
            ),
          if (!compact) const SizedBox(height: Space.lg),
          Text(
            error.message,
            style: compact ? text.bodySmall : text.bodyMedium,
            textAlign: TextAlign.center,
          ),
          if (canRetry) ...<Widget>[
            const SizedBox(height: Space.lg),
            OutlinedButton.icon(
              onPressed: () => onRetry?.call(),
              icon: const Icon(Icons.refresh_rounded, size: 18),
              label: const Text('إعادة المحاولة'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, ControlHeight.md),
                padding: const EdgeInsets.symmetric(horizontal: Space.xl),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// The tone of an inline notice. Ordered by how much it should worry someone.
enum NoticeTone { info, warning, error, success }

/// A banner inside a screen, for something true about the content rather than
/// about the request.
///
/// Distinct from [AppErrorView], which replaces a screen. "Your basket has an
/// item that went out of stock" must sit *above* the basket, because the customer
/// needs to see which item; blanking the list to say so would hide the answer.
class AppNotice extends StatelessWidget {
  const AppNotice({
    required this.text,
    super.key,
    this.tone = NoticeTone.info,
    this.icon,
    this.action,
  });

  final String text;
  final NoticeTone tone;
  final IconData? icon;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final (Color background, Color foreground) = switch (tone) {
      NoticeTone.info => (colors.infoSurface, colors.info),
      NoticeTone.warning => (colors.warningSurface, colors.warning),
      NoticeTone.error => (colors.errorSurface, colors.error),
      NoticeTone.success => (colors.successSurface, colors.success),
    };
    final Widget? cta = action;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(Radii.md),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(icon ?? Icons.info_outline_rounded, size: 18, color: foreground),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              text,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: foreground),
            ),
          ),
          if (cta != null) ...<Widget>[const SizedBox(width: Space.sm), cta],
        ],
      ),
    );
  }
}

/// A screen with nothing on it, and a way out.
///
/// An empty result and a failure look identical to a customer unless the app
/// says which it is, so this never borrows the error styling.
class AppEmptyView extends StatelessWidget {
  const AppEmptyView({
    required this.title,
    super.key,
    this.description,
    this.icon = Icons.inbox_outlined,
    this.action,
  });

  final String title;
  final String? description;
  final IconData icon;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? body = description;
    final Widget? cta = action;

    return Padding(
      padding: const EdgeInsets.all(Space.xl2),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: <Widget>[
          Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(
              color: colors.primarySurface,
              shape: BoxShape.circle,
            ),
            child: Icon(icon, color: colors.primary, size: 32),
          ),
          const SizedBox(height: Space.xl),
          Text(title, style: text.titleMedium, textAlign: TextAlign.center),
          if (body != null) ...<Widget>[
            const SizedBox(height: Space.sm),
            Text(
              body,
              style: text.bodySmall?.copyWith(color: colors.textSecondary),
              textAlign: TextAlign.center,
            ),
          ],
          if (cta != null) ...<Widget>[const SizedBox(height: Space.xl), cta],
        ],
      ),
    );
  }
}
