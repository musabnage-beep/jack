import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/tracking/location_source.dart';
import '../state/tracking_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';

/// What the app is doing with the driver's position, said plainly.
///
/// This widget exists because the brief's hardest requirement is a negative one:
/// the app must never claim to be tracking when Android has stopped it. So the
/// banner is driven entirely by [TrackingPhase] and has no "probably fine"
/// branch - [TrackingPhase.blocked] is drawn in the error colour, with the
/// reason spelled out and the one button that can actually resolve it.
///
/// It renders nothing at all when no order is in its window, which is most of a
/// shift. A permanent "tracking is off" strip would train drivers to ignore the
/// one time it says something that matters.
class TrackingBanner extends StatelessWidget {
  const TrackingBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final TrackingController tracking = context.watch<TrackingController>();
    if (tracking.phase == TrackingPhase.off) return const SizedBox.shrink();

    final JackColors colors = Theme.of(context).extension<JackColors>()!;
    final TextTheme text = Theme.of(context).textTheme;
    final bool blocked = tracking.phase == TrackingPhase.blocked;

    final Color tint = blocked
        ? colors.error
        : tracking.isForegroundOnly
        ? colors.warning
        : colors.success;

    return Container(
      // Leading space belongs to the banner rather than to the list around it,
      // so that a screen which shows nothing here leaves no hole where it would
      // have been.
      margin: const EdgeInsets.only(top: Space.lg),
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: tint.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(Radii.md),
        border: Border.all(color: tint.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(
                blocked ? Icons.location_off_outlined : Icons.my_location,
                size: 20,
                color: tint,
              ),
              const SizedBox(width: Space.sm),
              Expanded(
                child: Text(
                  _headline(tracking),
                  style: text.titleSmall?.copyWith(color: tint),
                ),
              ),
            ],
          ),
          if (_detail(tracking) case final String detail) ...<Widget>[
            const SizedBox(height: Space.xs),
            Text(detail, style: text.bodySmall),
          ],
          if (blocked) ...<Widget>[
            const SizedBox(height: Space.sm),
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: _Action(reason: tracking.block, tracking: tracking),
            ),
          ],
        ],
      ),
    );
  }

  String _headline(TrackingController tracking) => switch (tracking.phase) {
    TrackingPhase.off => '',
    TrackingPhase.starting => 'جارٍ تحديد موقعك...',
    TrackingPhase.blocked => 'العميل لا يرى موقعك',
    TrackingPhase.live =>
      tracking.isForegroundOnly
          ? 'العميل يتابع موقعك أثناء فتح التطبيق'
          : 'العميل يتابع موقعك الآن',
  };

  /// The second line, when there is something true worth adding.
  ///
  /// The pending count is deliberately worded as a dead spot rather than as an
  /// error. A queue building up is the app working exactly as designed, and a
  /// driver who reads it as a fault will start restarting the app mid-delivery.
  String? _detail(TrackingController tracking) {
    if (tracking.phase == TrackingPhase.blocked) {
      return tracking.block?.message;
    }
    if (tracking.isForegroundOnly) {
      return LocationBlock.backgroundDenied.message;
    }
    if (tracking.pending > 0) {
      return 'لا يوجد اتصال. ${tracking.pending} تحديث محفوظ وسيُرسل تلقائياً.';
    }
    return null;
  }
}

/// The single button that can resolve the refusal on screen.
///
/// A permanent refusal cannot be undone by asking again - Android will not show
/// the dialog a second time - so that case offers settings and every other case
/// offers a retry. Offering both always would mean half the time the button the
/// driver presses does nothing at all.
class _Action extends StatelessWidget {
  const _Action({required this.reason, required this.tracking});

  final LocationBlock? reason;
  final TrackingController tracking;

  @override
  Widget build(BuildContext context) {
    final bool toSettings = reason == LocationBlock.deniedForever;
    return FilledButton.tonalIcon(
      onPressed: toSettings ? tracking.openSettings : tracking.retryPermission,
      icon: Icon(toSettings ? Icons.settings_outlined : Icons.refresh),
      label: Text(toSettings ? 'فتح الإعدادات' : 'إعادة المحاولة'),
    );
  }
}
