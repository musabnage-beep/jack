import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/money.dart';
import '../models/earnings.dart';
import '../state/async_value.dart';
import '../state/earnings_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/brand_chrome.dart';
import '../widgets/error_view.dart';
import '../widgets/panels.dart';

/// المستحقات - what was earned, and what is owed.
///
/// The screen is laid out around one distinction that the rest of it exists to
/// protect: money coming *to* the driver and money the driver is holding *for*
/// the branch are different kinds of thing, and nothing here adds them. The pay
/// is the green figure at the top; the cash is a separate card, in the colour of
/// a thing outstanding, and the two are never in the same block.
///
/// Cash in hand sits outside the period selector rather than inside it, because
/// it is the only figure on the screen that is not about a window. It is what the
/// driver owes the branch tonight regardless of which day the notes came from,
/// and putting it under a tab marked "اليوم" would invite a driver to settle
/// today's takings and walk off with last Thursday's.
class EarningsScreen extends StatelessWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final EarningsController controller = context.watch<EarningsController>();
    final DriverEarningsSummary? summary = controller.summary.valueOrNull;
    final EarningsWindow? window = summary?.window(controller.period);

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: controller.refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: <Widget>[
            _Hero(period: controller.period, window: window),
            Padding(
              padding: const EdgeInsets.all(kScreenPadding),
              child: switch (controller.summary) {
                AsyncIdle<DriverEarningsSummary>() ||
                AsyncLoading<DriverEarningsSummary>() => const Padding(
                  padding: EdgeInsets.only(top: Space.xl4),
                  child: Center(child: CircularProgressIndicator()),
                ),
                AsyncFailure<DriverEarningsSummary>(:final error) => Padding(
                  padding: const EdgeInsets.only(top: Space.xl2),
                  child: ErrorView(error: error, onRetry: controller.refresh),
                ),
                AsyncData<DriverEarningsSummary>(:final value) ||
                AsyncRefreshing<DriverEarningsSummary>(
                  :final value,
                ) => _Summary(
                  summary: value,
                  period: controller.period,
                  onPeriodChanged: controller.setPeriod,
                ),
              },
            ),
          ],
        ),
      ),
    );
  }
}

/// The one figure the tab was opened for, on the green.
///
/// Shows a dash rather than a zero until the server has answered. "0.00 ر.س" is
/// a statement about a driver's week and a placeholder must not make it.
class _Hero extends StatelessWidget {
  const _Hero({required this.period, required this.window});

  final EarningsPeriod period;
  final EarningsWindow? window;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return BrandBanner(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            'المستحقات',
            style: text.titleLarge?.copyWith(color: c.onBrandHeader),
          ),
          const SizedBox(height: Space.xl),
          Text(
            'إجمالي الأرباح · ${period.label}',
            style: text.labelMedium?.copyWith(color: c.onBrandHeaderMuted),
          ),
          const SizedBox(height: Space.xs),
          FittedBox(
            child: Text(
              window == null ? '—' : formatMoney(window!.earnings),
              style: text.displayMedium?.copyWith(
                color: c.onBrandHeader,
                fontFeatures: tabularFigures,
              ),
            ),
          ),
          const SizedBox(height: Space.xs),
          Text(
            window == null
                ? 'بانتظار أرقام الخادم.'
                : '${formatCount(window!.deliveredOrders)} طلب مُسلّم في هذه '
                      'الفترة.',
            style: text.bodySmall?.copyWith(color: c.onBrandHeaderMuted),
          ),
        ],
      ),
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary({
    required this.summary,
    required this.period,
    required this.onPeriodChanged,
  });

  final DriverEarningsSummary summary;
  final EarningsPeriod period;
  final ValueChanged<EarningsPeriod> onPeriodChanged;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final EarningsWindow? window = summary.window(period);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        PillSwitch<EarningsPeriod>(
          values: EarningsPeriod.values,
          selected: period,
          labelOf: (EarningsPeriod value) => value.label,
          onChanged: onPeriodChanged,
        ),
        const SizedBox(height: Space.lg),
        _CashInHand(
          amount: summary.cashInHand,
          collections: summary.unsettledCollections,
        ),
        const SizedBox(height: Space.lg),
        // All three windows at once, under the one that is selected. A driver
        // comparing today against the month should not have to press a switch
        // and remember a number.
        SectionCard(
          title: 'الأرباح حسب الفترة',
          padding: const EdgeInsets.symmetric(
            horizontal: Space.lg,
            vertical: Space.md,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              for (final EarningsPeriod value in EarningsPeriod.values)
                MetricRow(
                  icon: Icons.calendar_today_outlined,
                  label: value.label,
                  value: switch (summary.window(value)) {
                    final EarningsWindow w => formatMoney(w.earnings),
                    null => '—',
                  },
                  emphasised: value == period,
                ),
            ],
          ),
        ),
        const SizedBox(height: Space.lg),
        if (window == null)
          Padding(
            padding: const EdgeInsets.only(top: Space.xl),
            child: Text(
              'لم تصل أرقام هذه الفترة. اسحب للتحديث.',
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: c.textTertiary),
            ),
          )
        else
          _Breakdown(window),
        const SizedBox(height: Space.lg),
        _HowPayWorks(summary.compensation),
        const SizedBox(height: Space.lg),
        Text(
          'الأرقام تُحسب على الخادم من الطلبات المُسلّمة فقط، ولا تتأثر بما يعرضه '
          'التطبيق.',
          style: Theme.of(
            context,
          ).textTheme.labelSmall?.copyWith(color: c.textTertiary),
        ),
      ],
    );
  }
}

/// The debt, and it is labelled as one.
///
/// The count beside it is there so a driver can check the figure against the
/// orders they remember taking cash for. A total with nothing to count against
/// is a total they can only accept or dispute.
class _CashInHand extends StatelessWidget {
  const _CashInHand({required this.amount, required this.collections});

  final int amount;
  final int collections;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool settled = amount == 0;
    final Color onSurface = settled ? c.success : c.warning;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: settled ? c.successSurface : c.warningSurface,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(
                Icons.account_balance_wallet_rounded,
                size: 20,
                color: onSurface,
              ),
              const SizedBox(width: Space.sm),
              Expanded(
                child: Text(
                  'نقد بحوزتك',
                  style: text.labelLarge?.copyWith(color: onSurface),
                ),
              ),
              Text(
                formatMoney(amount),
                style: text.titleLarge?.copyWith(
                  color: onSurface,
                  fontFeatures: tabularFigures,
                ),
              ),
            ],
          ),
          const SizedBox(height: Space.sm),
          Text(
            settled
                ? 'لا توجد مبالغ غير مُسوّاة. كل ما حصّلته سُلّم للفرع.'
                : 'من ${formatCount(collections)} طلب. تخصّ الفرع وتُسلّم عند '
                      'التسوية، ولو كانت من يوم سابق.',
            style: text.bodySmall?.copyWith(color: onSurface),
          ),
        ],
      ),
    );
  }
}

class _Breakdown extends StatelessWidget {
  const _Breakdown(this.window);

  final EarningsWindow window;

  @override
  Widget build(BuildContext context) {
    return SectionCard(
      title: 'تفاصيل ${window.period.label}',
      padding: const EdgeInsets.symmetric(
        horizontal: Space.lg,
        vertical: Space.md,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          MetricRow(
            icon: Icons.check_circle_outline,
            label: 'طلبات مُسلّمة',
            value: formatCount(window.deliveredOrders),
          ),
          MetricRow(
            icon: Icons.payments_outlined,
            label: 'نقد حصّلته في الفترة',
            value: formatMoney(window.cashCollected),
          ),
          // Outstanding *from this window*, which is a question about now asked
          // over a past period: last month's figure should be zero, and a number
          // here means something was never handed in.
          MetricRow(
            icon: Icons.hourglass_bottom_rounded,
            label: 'منها لم تُسوَّ بعد',
            value: formatMoney(window.cashOutstanding),
          ),
          MetricRow(
            icon: Icons.local_shipping_outlined,
            label: 'أجور التوصيل التي حصّلها الفرع',
            value: formatMoney(window.deliveryFees),
          ),
          MetricRow(
            icon: Icons.shopping_bag_outlined,
            label: 'قيمة الطلبات التي حملتها',
            value: formatMoney(window.orderValue),
          ),
        ],
      ),
    );
  }
}

/// Why the total is the total.
///
/// Both figures come from the server's settings, so a branch that changes what
/// it pays does not need this app rebuilt - and a driver reading "15 ر.س عن كل
/// طلب، زائد نصف أجرة التوصيل" can check their own total.
class _HowPayWorks extends StatelessWidget {
  const _HowPayWorks(this.compensation);

  final DriverCompensation compensation;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final List<String> parts = <String>[
      if (compensation.perDeliveryFee > 0)
        '${formatMoney(compensation.perDeliveryFee)} عن كل طلب',
      if (compensation.deliveryFeeShareBasisPoints > 0)
        '${formatCount(compensation.sharePercent)}٪ من أجرة التوصيل',
    ];

    return SectionCard(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.info_outline, size: 20, color: c.textTertiary),
          const SizedBox(width: Space.md),
          Expanded(
            child: Text(
              parts.isEmpty
                  ? 'طريقة حساب المستحقات يحدّدها الفرع.'
                  : 'طريقة الحساب حالياً: ${parts.join(' + ')}.',
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: c.textSecondary),
            ),
          ),
        ],
      ),
    );
  }
}
