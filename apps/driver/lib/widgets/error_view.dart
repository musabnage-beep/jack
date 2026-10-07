import 'package:flutter/material.dart';

import '../core/api/api_exception.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// A failure, with the one thing the driver can do about it.
///
/// The retry button is offered only when retrying could work. A
/// `DRIVER_PROFILE_REQUIRED` is not a transient failure and a button that
/// re-issued the same refusal would be the app pretending the driver had done
/// something wrong; for those, the honest next step is the branch.
class ErrorView extends StatelessWidget {
  const ErrorView({required this.error, this.onRetry, super.key});

  final ApiException error;
  final Future<void> Function()? onRetry;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final bool retryable = onRetry != null && !error.requiresBranch;

    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl2),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Icon(
              error.isNetwork ? Icons.wifi_off_rounded : Icons.error_outline,
              size: 40,
              color: error.requiresBranch ? c.warning : c.error,
            ),
            const SizedBox(height: Space.lg),
            Text(
              error.message,
              style: Theme.of(context).textTheme.bodyMedium,
              textAlign: TextAlign.center,
            ),
            if (retryable) ...<Widget>[
              const SizedBox(height: Space.xl),
              OutlinedButton.icon(
                onPressed: () => onRetry!(),
                icon: const Icon(Icons.refresh),
                label: const Text('إعادة المحاولة'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// A one-line banner for a failure that sits above content which is still valid.
///
/// Used for a poll that failed while an address is on screen: the address did
/// not become wrong, so it stays, and the banner says the list may be stale.
class ErrorBanner extends StatelessWidget {
  const ErrorBanner({required this.message, super.key});

  final String message;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(
        horizontal: Space.lg,
        vertical: Space.md,
      ),
      color: c.warningSurface,
      child: Row(
        children: <Widget>[
          Icon(Icons.info_outline, size: 18, color: c.warning),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              message,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: c.warning),
            ),
          ),
        ],
      ),
    );
  }
}
