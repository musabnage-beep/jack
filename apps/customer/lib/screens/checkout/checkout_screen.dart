import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/idempotency.dart';
import '../../core/labels.dart';
import '../../core/money.dart';
import '../../data/order_repository.dart';
import '../../models/address.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../models/quote.dart';
import '../../models/settings.dart';
import '../../state/address_controller.dart';
import '../../state/async_value.dart';
import '../../state/branch_controller.dart';
import '../../state/cart_controller.dart';
import '../../state/session_controller.dart';
import '../../state/settings_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';
import '../../ui/price_text.dart';
import '../../ui/state_views.dart';
import '../orders/totals_summary.dart';

/// The last screen before an order exists.
///
/// Every figure on it comes from a server quote, and the button that places the
/// order is enabled by the server's own `canCheckout`. That is not caution for
/// its own sake: if this screen decided for itself that the basket clears the
/// branch minimum, there would be two implementations of the rule and the day
/// they disagree the customer sees an enabled button that answers 409.
class CheckoutScreen extends StatefulWidget {
  const CheckoutScreen({super.key});

  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  FulfillmentType _fulfillment = FulfillmentType.delivery;
  Address? _address;
  PaymentMethod _method = PaymentMethod.cod;

  final TextEditingController _coupon = TextEditingController();
  final TextEditingController _notes = TextEditingController();

  /// The applied code, which is not what is in the box. A customer who typed
  /// three letters of a coupon and stopped has not applied it, and the quote
  /// must not be re-fetched on every keystroke to find that out.
  String? _appliedCoupon;

  /// Minted on the first press of "confirm" and reused by every retry of that
  /// same press. Cleared when the customer changes something that makes the
  /// next press a different order.
  String? _attemptKey;

  ApiException? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();

    // The store's settings arrive after launch, so the default above may be a
    // method this store does not accept. Moving the selection here rather than
    // leaving it to be refused at the payment screen keeps the refusal before
    // the order exists.
    final List<PaymentMethod> offered = _MethodPicker.offered(
      context.watch<SettingsController>().settings,
    );
    if (offered.isNotEmpty && !offered.contains(_method)) {
      _method = offered.first;
      _invalidateAttempt();
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_bootstrap());
    });
  }

  @override
  void dispose() {
    _coupon.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _bootstrap() async {
    final AddressController addresses = context.read<AddressController>();
    await addresses.load();
    if (!mounted) return;
    setState(() => _address = addresses.preferred);
    await _refreshQuote();
  }

  Future<void> _refreshQuote() async {
    await context.read<CartController>().refreshQuote(
      fulfillmentType: _fulfillment,
      addressId: _fulfillment == FulfillmentType.delivery ? _address?.id : null,
      couponCode: _appliedCoupon,
    );
  }

  /// Anything that changes what would be ordered invalidates the attempt.
  ///
  /// Reusing the key across a changed basket or a changed address is worse than
  /// not having one: the server would replay the *first* attempt's response and
  /// the customer would be told their new order succeeded when the old one did.
  void _invalidateAttempt() => _attemptKey = null;

  Future<void> _setFulfillment(FulfillmentType value) async {
    if (_fulfillment == value) return;
    setState(() {
      _fulfillment = value;
      _failure = null;
      _invalidateAttempt();
    });
    await _refreshQuote();
  }

  Future<void> _pickAddress() async {
    final Address? picked = await context.push<Address>(
      '/addresses?selecting=1',
    );
    if (picked == null || !mounted) return;
    setState(() {
      _address = picked;
      _failure = null;
      _invalidateAttempt();
    });
    await _refreshQuote();
  }

  Future<void> _applyCoupon() async {
    final String code = _coupon.text.trim().toUpperCase();
    setState(() {
      _appliedCoupon = code.isEmpty ? null : code;
      _failure = null;
      _invalidateAttempt();
    });
    await _refreshQuote();
  }

  Future<void> _placeOrder(Quote quote) async {
    final CartController cart = context.read<CartController>();
    final BranchController branch = context.read<BranchController>();
    final SessionController session = context.read<SessionController>();
    final OrderRepository orders = context.read<OrderRepository>();
    final GoRouter router = GoRouter.of(context);

    final String? branchId = branch.branchId;
    if (branchId == null) return;

    final String key = _attemptKey ??= newIdempotencyKey();

    setState(() => _failure = null);
    try {
      final Order order = await orders.checkout(
        branchId: branchId,
        idempotencyKey: key,
        paymentMethod: _method,
        fulfillmentType: _fulfillment,
        addressId: _address?.id,
        couponCode: _appliedCoupon,
        notes: _notes.text,
        // What was on screen. The server compares and refuses with
        // PRICE_CHANGED rather than charging a figure the customer never saw.
        expectedTotal: quote.totals.total,
        locale: session.locale,
      );

      cart.onOrderPlaced();
      if (!mounted) return;

      // Cash is settled at the door, so there is nothing to pay here. Anything
      // else goes straight to the payment sheet - an order left unpaid at this
      // exact moment is the one a customer assumes went through.
      unawaited(
        router.pushReplacement(
          order.awaitsPayment
              ? '/orders/${order.id}/pay'
              : '/orders/${order.id}/placed',
          extra: order,
        ),
      );
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _failure = error);

      // The basket was repriced under us, or a shelf ran short. Either way the
      // figures on screen are now wrong, and the next press is a new order.
      if (error.code == ErrorCodes.priceChanged ||
          error.code == ErrorCodes.insufficientStock ||
          error.code == ErrorCodes.productUnavailable) {
        _invalidateAttempt();
        await cart.load();
        await _refreshQuote();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final CartController cart = context.watch<CartController>();
    final AsyncValue<Quote>? quote = cart.quote;

    return Scaffold(
      appBar: AppBar(title: const Text('إتمام الطلب')),
      body: SafeArea(
        child: switch (quote) {
          null || AsyncIdle<Quote>() || AsyncLoading<Quote>() =>
            const AppLoadingView(message: 'نحسب إجمالي طلبك'),
          AsyncFailure<Quote>(:final ApiException error) => AppErrorView(
            error: error,
            onRetry: _refreshQuote,
          ),
          AsyncData<Quote>(:final Quote value) ||
          AsyncRefreshing<Quote>(:final Quote value) => _Body(
            quote: value,
            fulfillment: _fulfillment,
            onFulfillmentChanged: _setFulfillment,
            address: _address,
            onPickAddress: _pickAddress,
            coupon: _coupon,
            appliedCoupon: _appliedCoupon,
            onApplyCoupon: _applyCoupon,
            notes: _notes,
            method: _method,
            onMethodChanged: (PaymentMethod value) => setState(() {
              _method = value;
              _invalidateAttempt();
            }),
            failure: _failure,
            busy: quote.isBusy,
          ),
        },
      ),
      bottomNavigationBar: switch (quote) {
        AsyncData<Quote>(:final Quote value) ||
        AsyncRefreshing<Quote>(:final Quote value) => _ConfirmBar(
          quote: value,
          method: _method,
          // Busy means the totals on screen are already stale. Confirming
          // against them would send an `expectedTotal` we know is old.
          onConfirm:
              value.canCheckout &&
                  !(quote?.isBusy ?? false) &&
                  _MethodPicker.offered(
                    context.watch<SettingsController>().settings,
                  ).isNotEmpty
              ? () => _placeOrder(value)
              : null,
        ),
        _ => null,
      },
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({
    required this.quote,
    required this.fulfillment,
    required this.onFulfillmentChanged,
    required this.address,
    required this.onPickAddress,
    required this.coupon,
    required this.appliedCoupon,
    required this.onApplyCoupon,
    required this.notes,
    required this.method,
    required this.onMethodChanged,
    required this.failure,
    required this.busy,
  });

  final Quote quote;
  final FulfillmentType fulfillment;
  final Future<void> Function(FulfillmentType) onFulfillmentChanged;
  final Address? address;
  final Future<void> Function() onPickAddress;
  final TextEditingController coupon;
  final String? appliedCoupon;
  final Future<void> Function() onApplyCoupon;
  final TextEditingController notes;
  final PaymentMethod method;
  final ValueChanged<PaymentMethod> onMethodChanged;
  final ApiException? failure;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final CouponRejection? rejection = quote.couponError;
    final ApiException? error = failure;

    return ListView(
      padding: const EdgeInsets.fromLTRB(
        kScreenPadding,
        kScreenPadding,
        kScreenPadding,
        Space.xl3,
      ),
      children: <Widget>[
        if (error != null) ...<Widget>[
          AppNotice(
            text: error.message,
            tone: NoticeTone.error,
            icon: Icons.error_outline_rounded,
          ),
          const SizedBox(height: Space.lg),
        ],

        // Every reason the server would refuse, in its order, before the
        // customer reaches a disabled button and has to guess why.
        for (final QuoteBlocker blocker in quote.blockers) ...<Widget>[
          AppNotice(
            text: blocker.label,
            tone: NoticeTone.warning,
            icon: Icons.warning_amber_rounded,
          ),
          const SizedBox(height: Space.sm),
        ],
        if (quote.blockers.isNotEmpty) const SizedBox(height: Space.md),

        const _SectionTitle('طريقة الاستلام'),
        SegmentedButton<FulfillmentType>(
          segments: <ButtonSegment<FulfillmentType>>[
            for (final FulfillmentType type in FulfillmentType.values)
              ButtonSegment<FulfillmentType>(
                value: type,
                label: Text(type.label),
                icon: Icon(
                  type == FulfillmentType.delivery
                      ? Icons.delivery_dining_rounded
                      : Icons.storefront_rounded,
                  size: 18,
                ),
              ),
          ],
          selected: <FulfillmentType>{fulfillment},
          onSelectionChanged: (Set<FulfillmentType> selection) =>
              unawaited(onFulfillmentChanged(selection.first)),
        ),

        if (fulfillment == FulfillmentType.delivery) ...<Widget>[
          const SizedBox(height: Space.xl),
          const _SectionTitle('عنوان التوصيل'),
          _AddressCard(address: address, onTap: onPickAddress),
        ],

        const SizedBox(height: Space.xl),
        const _SectionTitle('كوبون الخصم'),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Expanded(
              child: TextField(
                controller: coupon,
                textCapitalization: TextCapitalization.characters,
                textInputAction: TextInputAction.done,
                decoration: InputDecoration(
                  hintText: 'أدخل الكود',
                  errorText: rejection?.message,
                ),
                onSubmitted: (_) => unawaited(onApplyCoupon()),
              ),
            ),
            const SizedBox(width: Space.md),
            SizedBox(
              width: 96,
              child: AppButton(
                label: appliedCoupon == null ? 'تطبيق' : 'تحديث',
                variant: AppButtonVariant.outlined,
                onPressed: onApplyCoupon,
              ),
            ),
          ],
        ),
        if (quote.coupon != null) ...<Widget>[
          const SizedBox(height: Space.sm),
          AppNotice(
            text:
                'تم تطبيق ${quote.coupon!.code} '
                '(-${formatMoney(quote.coupon!.discount)})',
            tone: NoticeTone.success,
            icon: Icons.local_offer_outlined,
          ),
        ],

        const SizedBox(height: Space.xl),
        const _SectionTitle('طريقة الدفع'),
        _MethodPicker(value: method, onChanged: onMethodChanged),

        const SizedBox(height: Space.xl),
        const _SectionTitle('ملاحظات للفرع'),
        TextField(
          controller: notes,
          maxLines: 3,
          maxLength: 500,
          decoration: const InputDecoration(hintText: 'مثال: اتركه عند الباب'),
        ),

        const SizedBox(height: Space.lg),
        TotalsSummary(
          totals: quote.totals,
          fulfillmentType: fulfillment,
          couponCode: quote.coupon?.code,
        ),
      ],
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: Space.md),
    child: Text(text, style: Theme.of(context).textTheme.titleSmall),
  );
}

class _AddressCard extends StatelessWidget {
  const _AddressCard({required this.address, required this.onTap});

  final Address? address;
  final Future<void> Function() onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final Address? value = address;

    return Material(
      color: colors.surface,
      borderRadius: Radii.cardRadius,
      child: InkWell(
        onTap: () => unawaited(onTap()),
        borderRadius: Radii.cardRadius,
        child: Container(
          padding: const EdgeInsets.all(Space.lg),
          decoration: BoxDecoration(
            borderRadius: Radii.cardRadius,
            border: Border.all(
              color: value == null ? colors.error : colors.border,
            ),
          ),
          child: Row(
            children: <Widget>[
              Icon(
                value?.label.icon ?? Icons.add_location_alt_outlined,
                color: value == null ? colors.error : colors.primary,
              ),
              const SizedBox(width: Space.md),
              Expanded(
                child: value == null
                    ? Text(
                        'اختر عنوان التوصيل',
                        style: text.titleSmall?.copyWith(color: colors.error),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            '${value.label.label} · ${value.recipientName}',
                            style: text.titleSmall,
                          ),
                          const SizedBox(height: Space.xs),
                          Text(
                            value.summary,
                            style: text.bodySmall?.copyWith(
                              color: colors.textSecondary,
                            ),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
              ),
              const Icon(Icons.chevron_left_rounded),
            ],
          ),
        ),
      ),
    );
  }
}

/// The methods this build can actually complete.
///
/// Apple Pay is offered only where it can be presented; a button that opens
/// nothing is worse than one absent option. `wallet` is omitted entirely -
/// there is no way to fund one in this app, so it could only ever fail.
///
/// The rest of the list is the store's to decide. An admin who switches STC Pay
/// off must not leave a button here that works all the way to
/// `POST /orders/:id/payments` and then fails - by which point the order exists
/// and the customer is holding an unpayable one.
class _MethodPicker extends StatelessWidget {
  const _MethodPicker({required this.value, required this.onChanged});

  final PaymentMethod value;
  final ValueChanged<PaymentMethod> onChanged;

  static bool get _supportsApplePay => !kIsWeb && Platform.isIOS;

  /// The store's enabled set, in the app's own display order, minus anything
  /// this device cannot actually present.
  static List<PaymentMethod> offered(StoreSettings settings) => <PaymentMethod>[
    PaymentMethod.card,
    if (_supportsApplePay) PaymentMethod.applePay,
    PaymentMethod.stcPay,
    PaymentMethod.cod,
  ].where(settings.allows).toList();

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    final List<PaymentMethod> methods = offered(
      context.watch<SettingsController>().settings,
    );

    if (methods.isEmpty) {
      // A store that accepts nothing this app can present. Saying so is the
      // only honest thing left; the confirm button is disabled to match.
      return Text(
        'لا توجد طريقة دفع متاحة حالياً. تواصل مع خدمة العملاء.',
        style: Theme.of(
          context,
        ).textTheme.bodyMedium?.copyWith(color: colors.textSecondary),
      );
    }

    return Column(
      children: <Widget>[
        for (final PaymentMethod method in methods)
          Padding(
            padding: const EdgeInsets.only(bottom: Space.sm),
            child: Material(
              color: method == value ? colors.primarySurface : colors.surface,
              borderRadius: Radii.cardRadius,
              child: InkWell(
                onTap: () => onChanged(method),
                borderRadius: Radii.cardRadius,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: Space.lg,
                    vertical: Space.md,
                  ),
                  decoration: BoxDecoration(
                    borderRadius: Radii.cardRadius,
                    border: Border.all(
                      color: method == value ? colors.primary : colors.border,
                      width: method == value ? 2 : 1,
                    ),
                  ),
                  child: Row(
                    children: <Widget>[
                      Icon(
                        method.icon,
                        color: method == value
                            ? colors.primary
                            : colors.textSecondary,
                      ),
                      const SizedBox(width: Space.md),
                      Expanded(
                        child: Text(
                          method.label,
                          style: Theme.of(context).textTheme.bodyMedium,
                        ),
                      ),
                      // Drawn rather than a real [Radio]: the whole row is the
                      // hit target, and a nested control would give the same
                      // choice two tappable areas with different sizes.
                      Icon(
                        method == value
                            ? Icons.radio_button_checked_rounded
                            : Icons.radio_button_unchecked_rounded,
                        color: method == value
                            ? colors.primary
                            : colors.borderStrong,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _ConfirmBar extends StatelessWidget {
  const _ConfirmBar({
    required this.quote,
    required this.method,
    required this.onConfirm,
  });

  final Quote quote;
  final PaymentMethod method;
  final Future<void> Function()? onConfirm;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsets.all(kScreenPadding),
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.border)),
      ),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Row(
              children: <Widget>[
                Text(
                  'الإجمالي',
                  style: text.bodySmall?.copyWith(color: colors.textSecondary),
                ),
                const Spacer(),
                PriceText(
                  quote.totals.total,
                  style: text.titleMedium,
                  color: colors.primary,
                ),
              ],
            ),
            const SizedBox(height: Space.md),
            AppButton(
              label: method.isOffline ? 'تأكيد الطلب' : 'تأكيد والمتابعة للدفع',
              onPressed: onConfirm,
            ),
          ],
        ),
      ),
    );
  }
}
