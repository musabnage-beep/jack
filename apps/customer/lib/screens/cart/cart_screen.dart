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
import '../../ui/brand_chrome.dart';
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
      // The same header every other tab wears. The reference gives the basket
      // no title of its own - the store selector on the left, one glyph on the
      // right - and the tab bar underneath already says which screen this is.
      //
      // That glyph is an ×, and the only thing on this screen it can honestly
      // mean is "empty the basket": the cart is a destination, not a sheet, so
      // there is nothing here to close.
      appBar: JackLocationBar(
        label: branch?.name.ar ?? 'اختر الفرع',
        onTap: () => context.push('/branches'),
        actions: <Widget>[
          if (!cart.isEmpty)
            IconButton(
              icon: const Icon(Icons.close_rounded),
              tooltip: 'إفراغ السلة',
              onPressed: () => unawaited(_confirmClear()),
            ),
          const SizedBox(width: Space.sm),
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
                const _CouponRow(),
                if (branch != null) ...<Widget>[
                  const SizedBox(height: Space.md),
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

    // One row, not two: name over unit over price hard against the start edge,
    // the stepper in the middle, the photograph at the end. That is the
    // arrangement the reference draws, and it is what let the row lose a line -
    // the stepper used to sit on a second row of its own under everything else.
    //
    // No outline while the line is fine. A white card on the page tint is drawn
    // by its shadow in this design; the border comes back in red when the
    // server has something to say about the line, because that *is* worth an
    // edge.
    return Container(
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: Radii.cardRadius,
        border: issue == null
            ? null
            : Border.all(color: colors.error, width: 1.5),
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: colors.textPrimary.withValues(alpha: 0.06),
            blurRadius: 10,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: InkWell(
                  onTap: onOpen,
                  borderRadius: BorderRadius.circular(Radii.sm),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      Text(
                        line.name.resolve(locale),
                        style: text.titleSmall,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: Space.xxs),
                      // The size being bought, not the unit price. The
                      // reference's second line is "1 كيلو" - what is in the
                      // bag - and the figure underneath it is what this line
                      // costs. Printing the unit price here as well made three
                      // numbers on a row that needs two.
                      Text(
                        '${formatQuantity(line.quantity * line.stepQuantity)} '
                        '${line.unit.label}',
                        style: text.bodySmall?.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                      const SizedBox(height: Space.xs),
                      PriceText(line.lineTotal, style: text.titleSmall),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: Space.sm),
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
                compact: true,
                onChanged: onChanged,
              ),
              const SizedBox(width: Space.sm),
              InkWell(
                onTap: onOpen,
                borderRadius: BorderRadius.circular(Radii.md),
                child: ProductImage(
                  url: line.imageUrl,
                  size: 64,
                  borderRadius: BorderRadius.circular(Radii.md),
                ),
              ),
            ],
          ),
          if (issue != null) ...<Widget>[
            const SizedBox(height: Space.sm),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: Text(
                issue.label,
                style: text.labelSmall?.copyWith(color: colors.error),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// "إضافة كوبون خصم", under the last line of the basket.
///
/// A link rather than a field. The code has to be validated against a quote -
/// the server decides whether it applies, and to what - and the quote is built
/// on the checkout screen out of the fulfilment type and the address, neither
/// of which exists yet here. So this opens the screen that owns the box instead
/// of growing a second one that cannot answer.
class _CouponRow extends StatelessWidget {
  const _CouponRow();

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Padding(
      padding: const EdgeInsets.only(top: Space.sm),
      child: Material(
        color: colors.surfaceMuted,
        borderRadius: BorderRadius.circular(Radii.md),
        child: InkWell(
          onTap: () => context.push('/checkout'),
          borderRadius: BorderRadius.circular(Radii.md),
          child: SizedBox(
            height: ControlHeight.md,
            child: Row(
              children: <Widget>[
                const SizedBox(width: Space.lg),
                Icon(
                  Icons.local_offer_outlined,
                  size: 18,
                  color: colors.textSecondary,
                ),
                const SizedBox(width: Space.sm),
                Text(
                  'إضافة كوبون خصم',
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(color: colors.textSecondary),
                ),
                const Spacer(),
              ],
            ),
          ),
        ),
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
      // A shadow instead of a rule, the same way the tab bar below it is
      // separated from the page.
      decoration: BoxDecoration(
        color: colors.surface,
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: colors.overlay.withValues(alpha: 0.06),
            blurRadius: 16,
            offset: const Offset(0, -4),
          ),
        ],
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
              // Still "المجموع الفرعي" where the reference prints "الإجمالي".
              // VAT, delivery and any coupon are decided by the quote on the
              // next screen, and a figure labelled "total" that the checkout
              // then adds to is the one difference between this design and the
              // reference that is worth keeping.
              Text(
                'المجموع الفرعي',
                style: text.bodyMedium?.copyWith(color: colors.textSecondary),
              ),
              const Spacer(),
              PriceText(
                cart.subtotal,
                style: text.titleLarge,
                color: colors.textPrimary,
              ),
            ],
          ),
          const SizedBox(height: Space.md),
          // No arrow. The reference's button is a purple block with one word
          // centred in it, and the glyph was pointing the wrong way anyway on
          // the half of the fleet that reads this screen left-to-right.
          AppButton(
            label: 'إتمام الطلب',
            onPressed: belowMinimum
                ? null
                : () async => context.push('/checkout'),
          ),
        ],
      ),
    );
  }
}
