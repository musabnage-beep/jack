import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/money.dart';
import '../models/earnings.dart';
import '../state/async_value.dart';
import '../state/earnings_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/error_view.dart';

/// المستحقات - what was earned, and what is owed.
///
/// The screen is laid out around one distinction that the rest of it exists to
/// protect: money coming *to* the driver and money the driver is holding *for*
/// the branch are different kinds of thing, and nothing here adds them.
///
/// Cash in hand sits above the period selector rather than inside it, because it
/// is the only figure on the screen that is not about a window. It is what the
/// driver owes the branch tonight regardless of which day the notes came from,
/// and putting it under a tab marked "اليوم" would invite a driver to settle
/// today's takings and walk off with last Thursday's.
class EarningsScreen extends StatelessWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final EarningsController controller = context.watch<EarningsController>();

    return Scaffold(
      appBar: AppBar(title: const Text('المستحقات')),
      body: RefreshIndicator(
        onRefresh: controller.refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(kScreenPadding),
          children: <Widget>[
            switch (controller.summary) {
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
              AsyncRefreshing<DriverEarningsSummary>(:final value) => _Summary(
                summary: value,
                period: controller.period,
                onPeriodChanged: controller.setPeriod,
              ),
            },
          ],
        ),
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
        _CashInHand(
          amount: summary.cashInHand,
          collections: summary.unsettledCollections,
        ),
        const SizedBox(height: Space.xl),
        SegmentedButton<EarningsPeriod>(
          segments: <ButtonSegment<EarningsPeriod>>[
            for (final EarningsPeriod value in EarningsPeriod.values)
              ButtonSegment<EarningsPeriod>(
                value: value,
                label: Text(value.label),
              ),
          ],
          selected: <EarningsPeriod>{period},
          showSelectedIcon: false,
          onSelectionChanged: (Set<EarningsPeriod> selection) =>
              onPeriodChanged(selection.first),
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
          _Window(window),
        const SizedBox(height: Space.xl),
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
    final bool settled = amount == 0;

    return _Figure(
      label: 'نقد بحوزتك',
      amount: amount,
      caption: settled
          ? 'لا توجد مبالغ غير مُسوّاة. كل ما حصّلته سُلّم للفرع.'
          : 'من ${formatCount(collections)} طلب. تخصّ الفرع وتُسلّم عند التسوية، '
                'ولو كانت من يوم سابق.',
      surface: settled ? c.successSurface : c.warningSurface,
      onSurface: settled ? c.success : c.warning,
      icon: Icons.account_balance_wallet_rounded,
    );
  }
}

class _Window extends StatelessWidget {
  const _Window(this.window);

  final EarningsWindow window;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        _Figure(
          label: 'مستحقاتك',
          amount: window.earnings,
          caption: 'ما يستحقه لك الفرع عن الطلبات التي سلّمتها في هذه الفترة.',
          surface: c.primarySurface,
          onSurface: c.onPrimarySurface,
          icon: Icons.two_wheeler_rounded,
        ),
        const SizedBox(height: Space.md),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(Space.lg),
            child: Column(
              children: <Widget>[
                _Row(
                  icon: Icons.check_circle_outline,
                  label: 'طلبات مُسلّمة',
                  value: formatCount(window.deliveredOrders),
                ),
                const Divider(height: Space.xl),
                _Row(
                  icon: Icons.payments_outlined,
                  label: 'نقد حصّلته في الفترة',
                  value: formatMoney(window.cashCollected),
                ),
                const Divider(height: Space.xl),
                // Outstanding *from this window*, which is a question about now
                // asked over a past period: last month's figure should be zero,
                // and a number here means something was never handed in.
                _Row(
                  icon: Icons.hourglass_bottom_rounded,
                  label: 'منها لم تُسوَّ بعد',
                  value: formatMoney(window.cashOutstanding),
                ),
                const Divider(height: Space.xl),
                _Row(
                  icon: Icons.local_shipping_outlined,
                  label: 'أجور التوصيل التي حصّلها الفرع',
                  value: formatMoney(window.deliveryFees),
                ),
                const Divider(height: Space.xl),
                _Row(
                  icon: Icons.shopping_bag_outlined,
                  label: 'قيمة الطلبات التي حملتها',
                  value: formatMoney(window.orderValue),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Why the total is the total.
///
/// Both figures come from the server's settings, so a branch that changes what
/// it pays does not need this app rebuilt - and a driver reading "١٥ ر.س عن كل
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

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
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
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.icon, required this.label, required this.value});

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final TextTheme text = Theme.of(context).textTheme;
    return Row(
      children: <Widget>[
        Icon(icon, size: 20, color: context.colors.textTertiary),
        const SizedBox(width: Space.md),
        Expanded(child: Text(label, style: text.bodyMedium)),
        Text(
          value,
          style: text.titleSmall?.copyWith(fontFeatures: tabularFigures),
        ),
      ],
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure({
    required this.label,
    required this.amount,
    required this.caption,
    required this.surface,
    required this.onSurface,
    required this.icon,
  });

  final String label;
  final int amount;
  final String caption;
  final Color surface;
  final Color onSurface;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final TextTheme text = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(color: surface, borderRadius: Radii.cardRadius),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(icon, size: 20, color: onSurface),
              const SizedBox(width: Space.sm),
              Text(label, style: text.labelLarge?.copyWith(color: onSurface)),
            ],
          ),
          const SizedBox(height: Space.md),
          Text(
            formatMoney(amount),
            style: text.displaySmall?.copyWith(
              color: onSurface,
              fontFeatures: tabularFigures,
            ),
          ),
          const SizedBox(height: Space.sm),
          Text(caption, style: text.bodySmall?.copyWith(color: onSurface)),
        ],
      ),
    );
  }
}
