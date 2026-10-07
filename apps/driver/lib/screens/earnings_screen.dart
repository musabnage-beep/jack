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
/// The two figures are deliberately not added together and deliberately not
/// styled alike. Delivery fees are money coming *to* the driver; collected cash
/// is money the driver is holding *for* the store. A screen that summed them
/// would tell a driver they had earned the price of someone's groceries.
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
            SegmentedButton<EarningsRange>(
              segments: <ButtonSegment<EarningsRange>>[
                for (final EarningsRange range in EarningsRange.values)
                  ButtonSegment<EarningsRange>(
                    value: range,
                    label: Text(range.label),
                  ),
              ],
              selected: <EarningsRange>{controller.range},
              showSelectedIcon: false,
              onSelectionChanged: (Set<EarningsRange> selection) =>
                  controller.setRange(selection.first),
            ),
            const SizedBox(height: Space.xl),
            switch (controller.earnings) {
              AsyncIdle<DriverEarnings>() ||
              AsyncLoading<DriverEarnings>() => const Padding(
                padding: EdgeInsets.only(top: Space.xl4),
                child: Center(child: CircularProgressIndicator()),
              ),
              AsyncFailure<DriverEarnings>(:final error) => Padding(
                padding: const EdgeInsets.only(top: Space.xl2),
                child: ErrorView(error: error, onRetry: controller.refresh),
              ),
              AsyncData<DriverEarnings>(:final value) ||
              AsyncRefreshing<DriverEarnings>(:final value) => _Summary(value),
            },
          ],
        ),
      ),
    );
  }
}

class _Summary extends StatelessWidget {
  const _Summary(this.earnings);

  final DriverEarnings earnings;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        _Figure(
          label: 'أجور التوصيل',
          amount: earnings.deliveryFees,
          caption: 'إجمالي أجور الطلبات التي سلّمتها خلال الفترة.',
          accent: c.primary,
          surface: c.primarySurface,
          onSurface: c.onPrimarySurface,
          icon: Icons.two_wheeler_rounded,
        ),
        const SizedBox(height: Space.md),
        _Figure(
          label: 'نقد بحوزتك',
          amount: earnings.codCollected,
          caption: 'مبالغ حصّلتها نقداً وتخصّ الفرع. تُسلّم عند التسوية.',
          accent: c.warning,
          surface: c.warningSurface,
          onSurface: c.warning,
          icon: Icons.account_balance_wallet_rounded,
        ),
        const SizedBox(height: Space.xl),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(Space.lg),
            child: Row(
              children: <Widget>[
                Icon(Icons.check_circle_outline, color: c.textTertiary),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Text(
                    'طلبات مُسلّمة',
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                ),
                Text(
                  formatCount(earnings.deliveredOrders),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontFeatures: tabularFigures,
                  ),
                ),
              ],
            ),
          ),
        ),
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

class _Figure extends StatelessWidget {
  const _Figure({
    required this.label,
    required this.amount,
    required this.caption,
    required this.accent,
    required this.surface,
    required this.onSurface,
    required this.icon,
  });

  final String label;
  final int amount;
  final String caption;
  final Color accent;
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
