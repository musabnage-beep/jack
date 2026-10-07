import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/location.dart';
import '../../core/money.dart';
import '../../models/branch.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';

/// Choosing the store.
///
/// Shown before anything can be browsed, because a product with no branch has no
/// price. The location permission is *offered*, never demanded: the full list is
/// there either way and a customer who declines can pick by name. Blocking the
/// catalogue behind a permission dialog is how an app gets uninstalled at the
/// first screen.
class BranchPickerScreen extends StatefulWidget {
  const BranchPickerScreen({super.key, this.canPop = false});

  /// False on the first run, where there is nothing to go back to.
  final bool canPop;

  @override
  State<BranchPickerScreen> createState() => _BranchPickerScreenState();
}

class _BranchPickerScreenState extends State<BranchPickerScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final BranchController branches = context.read<BranchController>();
      if (branches.branches.valueOrNull == null) {
        unawaited(branches.load());
      }
    });
  }

  Future<void> _useLocation() async {
    final BranchController branches = context.read<BranchController>();
    await branches.loadNearest();
    if (!mounted) return;

    final LocationFailure? failure = branches.locationFailure;
    if (failure == null) return;

    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    messenger.showSnackBar(
      SnackBar(
        content: Text(failure.message),
        action: failure == LocationFailure.deniedForever
            ? SnackBarAction(
                label: 'الإعدادات',
                onPressed: () =>
                    unawaited(const LocationService().openSettings()),
              )
            : null,
      ),
    );
  }

  Future<void> _select(Branch branch) async {
    final BranchController branches = context.read<BranchController>();
    final CartController cart = context.read<CartController>();
    final GoRouter router = GoRouter.of(context);

    await branches.select(branch);
    // The cart belongs to a branch. Switching store means asking for that
    // store's cart, not re-pricing the one already on screen.
    await cart.setBranch(branch.id);
    if (!mounted) return;

    if (widget.canPop && router.canPop()) {
      router.pop();
    } else {
      router.go('/');
    }
  }

  @override
  Widget build(BuildContext context) {
    final BranchController branches = context.watch<BranchController>();
    final String? selectedId = branches.branchId;

    return Scaffold(
      appBar: AppBar(
        title: const Text('اختر الفرع'),
        automaticallyImplyLeading: widget.canPop,
        actions: <Widget>[
          if (!widget.canPop)
            TextButton(
              onPressed: () =>
                  unawaited(context.read<SessionController>().signOut()),
              child: const Text('خروج'),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: <Widget>[
            Padding(
              padding: const EdgeInsets.all(kScreenPadding),
              child: OutlinedButton.icon(
                onPressed: () => unawaited(_useLocation()),
                icon: const Icon(Icons.my_location_rounded, size: 18),
                label: const Text('استخدم موقعي لعرض الأقرب'),
              ),
            ),
            Expanded(
              child: AsyncView<List<Branch>>(
                value: branches.branches,
                onRetry: branches.load,
                isEmpty: (List<Branch> list) => list.isEmpty,
                empty: const AppEmptyView(
                  title: 'لا توجد فروع متاحة حالياً',
                  description: 'حاول مرة أخرى بعد قليل',
                  icon: Icons.storefront_outlined,
                ),
                builder: (BuildContext context, List<Branch> list) =>
                    RefreshIndicator(
                      onRefresh: branches.load,
                      child: ListView.separated(
                        padding: const EdgeInsets.fromLTRB(
                          kScreenPadding,
                          0,
                          kScreenPadding,
                          Space.xl3,
                        ),
                        itemCount: list.length,
                        separatorBuilder: (_, _) =>
                            const SizedBox(height: Space.md),
                        itemBuilder: (BuildContext context, int index) {
                          final Branch branch = list[index];
                          return _BranchCard(
                            branch: branch,
                            selected: branch.id == selectedId,
                            onTap: branch.isActive
                                ? () => unawaited(_select(branch))
                                : null,
                          );
                        },
                      ),
                    ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _BranchCard extends StatelessWidget {
  const _BranchCard({
    required this.branch,
    required this.selected,
    required this.onTap,
  });

  final Branch branch;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final int? distance = branch.distanceMeters;

    return Material(
      color: selected ? colors.primarySurface : colors.surface,
      borderRadius: Radii.cardRadius,
      child: InkWell(
        onTap: onTap,
        borderRadius: Radii.cardRadius,
        child: Container(
          padding: const EdgeInsets.all(Space.lg),
          decoration: BoxDecoration(
            borderRadius: Radii.cardRadius,
            border: Border.all(
              color: selected ? colors.primary : colors.border,
              width: selected ? 2 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Icon(
                    Icons.storefront_rounded,
                    color: selected ? colors.primary : colors.textSecondary,
                  ),
                  const SizedBox(width: Space.md),
                  Expanded(child: Text(branch.name.ar, style: text.titleSmall)),
                  if (selected)
                    Icon(Icons.check_circle_rounded, color: colors.primary),
                ],
              ),
              const SizedBox(height: Space.sm),
              Text(
                branch.address.ar,
                style: text.bodySmall?.copyWith(color: colors.textSecondary),
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
              ),
              const SizedBox(height: Space.md),
              Wrap(
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: <Widget>[
                  if (!branch.isActive)
                    const InfoPill(
                      text: 'غير متاح',
                      tone: PillTone.error,
                      icon: Icons.block_rounded,
                    ),
                  if (distance != null)
                    InfoPill(
                      // Metres below a kilometre, kilometres above it. "1200 م"
                      // is a number the reader has to convert; "1.2 كم" is not.
                      text: distance < 1000
                          ? '$distance م'
                          : '${(distance / 1000).toStringAsFixed(1)} كم',
                      tone: branch.withinCoverage == false
                          ? PillTone.warning
                          : PillTone.neutral,
                      icon: Icons.near_me_outlined,
                    ),
                  if (branch.withinCoverage == false)
                    const InfoPill(
                      text: 'خارج نطاق التوصيل',
                      tone: PillTone.warning,
                      icon: Icons.warning_amber_rounded,
                    ),
                  InfoPill(
                    text: branch.minimumOrderAmount > 0
                        ? 'أقل طلب ${formatMoney(branch.minimumOrderAmount)}'
                        : 'لا حد أدنى',
                    tone: PillTone.neutral,
                    icon: Icons.shopping_basket_outlined,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
