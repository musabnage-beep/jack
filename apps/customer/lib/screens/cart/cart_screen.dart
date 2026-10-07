import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/labels.dart';
import '../../core/money.dart';
import '../../models/branch.dart';
import '../../models/cart.dart';
import '../../models/enums.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/buttons.dart';
import '../../ui/price_text.dart';
import '../../ui/product_image.dart';
import '../../ui/quantity_stepper.dart';
import '../../ui/state_views.dart';

/// The basket, as the branch prices it.
///
/// Nothing here is computed locally. The subtotal shown is the one the server
/// returned with the cart, and the line issues are the server's verdict on what
/// can still be bought. That is why an item can be sitting in the basket with a
/// red note on it: the add succeeded, and the shelf changed afterwards.
class CartScreen extends StatefulWidget {
  const CartScreen({super.key});

  @override
  State<CartScreen> createState() => _CartScreenState();
}

class _CartScreenState extends State<CartScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(context.read<CartController>().load());
    });
  }

  /// Surfaces the one-shot mutation error the controller parked for us.
  ///
  /// Read during build rather than pushed from the controller because a
  /// `ChangeNotifier` has no context and a snackbar needs one. Taking it clears
  /// it, so the same failure cannot reappear on the next unrelated rebuild.
  void _drainError(CartController cart) {
    final ApiException? error = cart.takeError();
    if (error == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.message)));
    });
  }

  Future<void> _confirmClear() async {
    final CartController cart = context.read<CartController>();
    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext context) => AlertDialog(
        title: const Text('إفراغ السلة؟'),
        content: const Text('سيتم حذف كل المنتجات من سلة هذا الفرع.'),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('تراجع'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('إفراغ'),
          ),
        ],
      ),
    );
    if (yes ?? false) await cart.clear();
  }

  @override
  Widget build(BuildContext context) {
    final CartController cart = context.watch<CartController>();
    final Branch? branch = context.watch<BranchController>().selected;
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    _drainError(cart);

    return Scaffold(
      appBar: AppBar(
        title: const Text('السلة'),
        actions: <Widget>[
          if (!cart.isEmpty)
            IconButton(
              icon: const Icon(Icons.delete_sweep_outlined),
              tooltip: 'إفراغ السلة',
              onPressed: () => unawaited(_confirmClear()),
            ),
        ],
      ),
      body: SafeArea(
        child: AsyncView<Cart>(
          value: cart.cart,
          onRetry: cart.load,
          isEmpty: (Cart value) => value.isEmpty,
          empty: AppEmptyView(
            title: 'سلتك فارغة',
            description: 'أضف منتجات من الفروع لتبدأ طلبك',
            icon: Icons.shopping_cart_outlined,
            action: FilledButton(
              onPressed: () => context.go('/'),
              child: const Text('تصفّح المنتجات'),
            ),
          ),
          builder: (BuildContext context, Cart value) => RefreshIndicator(
            onRefresh: cart.load,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(
                kScreenPadding,
                kScreenPadding,
                kScreenPadding,
                Space.xl3,
              ),
              children: <Widget>[
                if (value.hasIssues) ...<Widget>[
                  const AppNotice(
                    text:
                        'بعض المنتجات تغيّرت حالتها. عدّل الكميات المشار '
                        'إليها قبل إتمام الطلب.',
                    tone: NoticeTone.warning,
                    icon: Icons.warning_amber_rounded,
                  ),
                  const SizedBox(height: Space.lg),
                ],
                for (final CartLine line in value.items) ...<Widget>[
                  _CartRow(
                    line: line,
                    locale: locale,
                    busy: cart.isPending(line.productId),
                    onChanged: (int quantity) =>
                        unawaited(cart.setQuantity(line.productId, quantity)),
                    onOpen: () => context.push('/product/${line.productId}'),
                  ),
                  const SizedBox(height: Space.md),
                ],
                if (branch != null) ...<Widget>[
                  const SizedBox(height: Space.sm),
                  _FreeDeliveryHint(branch: branch, subtotal: value.subtotal),
                ],
              ],
            ),
          ),
        ),
      ),
      bottomNavigationBar: cart.isEmpty
          ? null
          : _CheckoutBar(cart: cart.value!, branch: branch),
    );
  }
}

class _CartRow extends StatelessWidget {
  const _CartRow({
    required this.line,
    required this.locale,
    required this.busy,
    required this.onChanged,
    required this.onOpen,
  });

  final CartLine line;
  final AppLocale locale;
  final bool busy;
  final void Function(int quantity) onChanged;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final CartLineIssue? issue = line.issue;

    return Container(
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: Radii.cardRadius,
        border: Border.all(color: issue == null ? colors.border : colors.error),
      ),
      child: Column(
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              InkWell(
                onTap: onOpen,
                borderRadius: BorderRadius.circular(Radii.md),
                child: ProductImage(
                  url: line.imageUrl,
                  size: 64,
                  borderRadius: BorderRadius.circular(Radii.md),
                ),
              ),
              const SizedBox(width: Space.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    InkWell(
                      onTap: onOpen,
                      child: Text(
                        line.name.resolve(locale),
                        style: text.bodyMedium,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(height: Space.xxs),
                    Text(
                      '${formatMoney(line.unitPrice)} / ${line.unit.label}',
                      style: text.bodySmall?.copyWith(
                        color: colors.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: Space.sm),
              PriceText(line.lineTotal, style: text.titleSmall),
            ],
          ),
          const SizedBox(height: Space.md),
          Row(
            children: <Widget>[
              QuantityStepper(
                quantity: line.quantity,
                // The shelf, not the global cap. Letting + run past what the
                // branch has produces a line the checkout will refuse, and the
                // customer finds out two screens later.
                max: line.availableQuantity > 0
                    ? (line.availableQuantity < 99
                          ? line.availableQuantity
                          : 99)
                    : line.quantity,
                step: line.stepQuantity,
                unit: line.unit,
                busy: busy,
                onChanged: onChanged,
              ),
              const Spacer(),
              if (issue != null)
                Flexible(
                  child: Text(
                    issue.label,
                    style: text.labelSmall?.copyWith(color: colors.error),
                    textAlign: TextAlign.end,
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// How much more buys free delivery, when that is a thing this branch does.
class _FreeDeliveryHint extends StatelessWidget {
  const _FreeDeliveryHint({required this.branch, required this.subtotal});

  final Branch branch;
  final int subtotal;

  @override
  Widget build(BuildContext context) {
    final int? remaining = branch.remainingForFreeDelivery(subtotal);

    if (!branch.deliversFreeEver) return const SizedBox.shrink();
    if (remaining == null) {
      return const AppNotice(
        text: 'التوصيل مجاني لهذا الطلب',
        tone: NoticeTone.success,
        icon: Icons.local_shipping_outlined,
      );
    }
    return AppNotice(
      text: 'أضف ${formatMoney(remaining)} للحصول على توصيل مجاني',
      icon: Icons.local_shipping_outlined,
    );
  }
}

/// The subtotal and the way forward.
///
/// It says "المجموع الفرعي", not "الإجمالي". VAT, delivery and any coupon are
/// decided at the quote, and calling this figure the total here would make the
/// checkout screen look like it added something.
class _CheckoutBar extends StatelessWidget {
  const _CheckoutBar({required this.cart, required this.branch});

  final Cart cart;
  final Branch? branch;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final int minimum = branch?.minimumOrderAmount ?? 0;
    final bool belowMinimum = minimum > 0 && cart.subtotal < minimum;

    return Container(
      padding: EdgeInsets.fromLTRB(
        kScreenPadding,
        Space.md,
        kScreenPadding,
        Space.md + MediaQuery.viewPaddingOf(context).bottom,
      ),
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.border)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          if (belowMinimum) ...<Widget>[
            AppNotice(
              text:
                  'الحد الأدنى للطلب ${formatMoney(minimum)} — '
                  'أضف ${formatMoney(minimum - cart.subtotal)}',
              tone: NoticeTone.warning,
              icon: Icons.shopping_basket_outlined,
            ),
            const SizedBox(height: Space.md),
          ],
          Row(
            children: <Widget>[
              Text(
                'المجموع الفرعي',
                style: text.bodyMedium?.copyWith(color: colors.textSecondary),
              ),
              const Spacer(),
              PriceText(cart.subtotal, style: text.titleMedium),
            ],
          ),
          const SizedBox(height: Space.md),
          AppButton(
            label: 'إتمام الطلب',
            icon: Icons.arrow_back_rounded,
            onPressed: belowMinimum
                ? null
                : () async => context.push('/checkout'),
          ),
        ],
      ),
    );
  }
}
