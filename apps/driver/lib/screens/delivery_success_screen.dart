import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../app/router.dart';
import '../core/money.dart';
import '../models/order.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';

/// The receipt for a delivery that just landed.
///
/// It exists for one reason: the server accepted the handover, and the driver
/// needs to know that before they walk away from the door. A screen that
/// returned silently to a list would leave them wondering whether the code they
/// typed went through, and a driver who wonders rings the branch.
///
/// Pushed over the order screen rather than routed to. There is no URL for
/// "this went well" - a deep link that produced one would be the app
/// congratulating a driver on a delivery that may not have happened - and the
/// order underneath is still there, now showing the delivered timeline, for
/// anyone who wants to check.
///
/// The cash line is the one piece of business on it. A driver who has just
/// handed over a cash order is holding money that is not theirs, and the last
/// thing they see about this order should be how much.
class DeliverySuccessScreen extends StatelessWidget {
  const DeliverySuccessScreen({required this.order, super.key});

  /// The order as the server returned it from the delivered transition.
  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final int cash = order.cashToCollect;

    return Scaffold(
      backgroundColor: c.surface,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(kScreenPadding),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const Spacer(),
              Center(
                child: Container(
                  width: 96,
                  height: 96,
                  decoration: BoxDecoration(
                    color: c.successSurface,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(Icons.check_rounded, size: 56, color: c.success),
                ),
              ),
              const SizedBox(height: Space.xl),
              Text(
                'تم التوصيل بنجاح',
                style: text.headlineSmall,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: Space.sm),
              Text(
                order.orderNumber,
                style: text.titleMedium?.copyWith(
                  color: c.textSecondary,
                  fontFeatures: tabularFigures,
                ),
                textAlign: TextAlign.center,
              ),

              if (cash > 0) ...<Widget>[
                const SizedBox(height: Space.xl),
                Container(
                  padding: const EdgeInsets.all(Space.lg),
                  decoration: BoxDecoration(
                    color: c.warningSurface,
                    borderRadius: Radii.cardRadius,
                  ),
                  child: Row(
                    children: <Widget>[
                      Icon(Icons.payments_outlined, color: c.warning),
                      const SizedBox(width: Space.md),
                      Expanded(
                        child: Text(
                          'بحوزتك ${formatMoney(cash)} نقداً من هذا الطلب.',
                          style: text.bodyMedium?.copyWith(color: c.warning),
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              const Spacer(),
              FilledButton(
                // Pops first, then switches tab. The receipt is a plain pushed
                // route and `go` would leave it sitting on top of the home
                // screen; the router is read before the pop because the context
                // it came from is gone after it.
                onPressed: () {
                  final GoRouter router = GoRouter.of(context);
                  Navigator.of(context).pop();
                  router.go(Routes.home);
                },
                child: const Text('العودة للرئيسية'),
              ),
              const SizedBox(height: Space.lg),
            ],
          ),
        ),
      ),
    );
  }
}
