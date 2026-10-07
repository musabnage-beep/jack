import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_exception.dart';
import '../../core/dates.dart';
import '../../core/idempotency.dart';
import '../../core/labels.dart';
import '../../data/order_repository.dart';
import '../../data/payment_repository.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../models/payment.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';
import '../../ui/price_text.dart';
import '../../ui/state_views.dart';

/// Paying for an order that already exists.
///
/// The order is created first and paid second, deliberately. A payment taken
/// before there is an order to attach it to is a charge with nowhere to go if
/// the next request fails, and reconciling that by hand is the worst job in a
/// grocery business.
///
/// Nothing here knows the amount. The intent is created against the order id
/// and the server answers with what is owed; a client that could name its own
/// figure could pay one riyal for a hundred-riyal basket.
class PaymentScreen extends StatefulWidget {
  const PaymentScreen({required this.orderId, super.key});

  final String orderId;

  @override
  State<PaymentScreen> createState() => _PaymentScreenState();
}

class _PaymentScreenState extends State<PaymentScreen>
    with WidgetsBindingObserver {
  /// Long enough not to hammer the API while a customer reads a bank page,
  /// short enough that the screen resolves itself shortly after they finish.
  static const Duration _pollInterval = Duration(seconds: 5);

  Order? _order;
  List<Payment> _attempts = const <Payment>[];
  ApiException? _failure;
  bool _loading = true;

  /// Belongs to the attempt, not to the request. A retry that minted a fresh
  /// key would be a second charge against the same order.
  String? _attemptKey;

  /// True from the moment the customer is handed to the bank until the order
  /// comes back settled. The button must not offer a second attempt while the
  /// first is still open in a browser.
  bool _awaitingProvider = false;

  Timer? _poll;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // The customer came back from the bank's page - or from anywhere else.
    // Either way the server is the only one who knows whether money moved.
    if (state == AppLifecycleState.resumed && _awaitingProvider) {
      unawaited(_load());
    }
  }

  Future<void> _load() async {
    final OrderRepository orders = context.read<OrderRepository>();
    final PaymentRepository payments = context.read<PaymentRepository>();

    try {
      final Order order = await orders.byId(widget.orderId);
      final List<Payment> attempts = await payments.list(widget.orderId);
      if (!mounted) return;

      setState(() {
        _order = order;
        _attempts = attempts;
        _failure = null;
        _loading = false;
        if (!order.awaitsPayment) _awaitingProvider = false;
      });

      _schedulePoll(order);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _failure = error;
        _loading = false;
      });
    }
  }

  /// Polls only while a hand-off is outstanding.
  ///
  /// A settled order will not change again, and an untouched screen with no
  /// attempt in flight has nothing to wait for.
  void _schedulePoll(Order order) {
    _poll?.cancel();
    if (!_awaitingProvider || !order.awaitsPayment) return;
    _poll = Timer(_pollInterval, () {
      if (mounted) unawaited(_load());
    });
  }

  Future<void> _pay(Order order) async {
    final PaymentRepository payments = context.read<PaymentRepository>();
    final String key = _attemptKey ??= newIdempotencyKey();

    setState(() => _failure = null);
    try {
      final PaymentIntent intent = await payments.createIntent(
        orderId: order.id,
        idempotencyKey: key,
        method: order.paymentMethod,
      );

      if (intent.needsRedirect) {
        setState(() => _awaitingProvider = true);
        final bool opened = await launchUrl(
          Uri.parse(intent.redirectUrl!),
          // The bank's own page, in the real browser, with the real address
          // bar. An in-app webview asking for card details is exactly what a
          // phishing page looks like, and teaching customers to accept it is a
          // harm that outlives this screen.
          mode: LaunchMode.externalApplication,
        );
        if (!mounted) return;
        if (!opened) {
          setState(() {
            _awaitingProvider = false;
            _failure = const ApiException(
              statusCode: 0,
              code: ErrorCodes.paymentFailed,
              message: 'تعذر فتح صفحة الدفع. تأكد من وجود متصفح على جهازك.',
            );
          });
          return;
        }
      }

      await _load();
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _awaitingProvider = false;
        _failure = error;
        // A settled order is not a failed attempt to retry; it is an answer.
        if (error.code == ErrorCodes.paymentAlreadySettled) _attemptKey = null;
      });
      if (error.code == ErrorCodes.paymentAlreadySettled) await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final Order? order = _order;
    final ApiException? failure = _failure;

    if (_loading) {
      return const Scaffold(body: AppLoadingView(message: 'نجهّز صفحة الدفع'));
    }

    if (order == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('الدفع')),
        body: AppErrorView(
          error: failure ?? const ApiException.malformed(),
          onRetry: _load,
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: const Text('الدفع'),
        // No back arrow while the bank has the customer: leaving now would
        // abandon a charge that may still land.
        automaticallyImplyLeading: !_awaitingProvider,
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(kScreenPadding),
          children: <Widget>[
            _Amount(order: order),
            const SizedBox(height: Space.xl),

            if (failure != null) ...<Widget>[
              AppNotice(
                text: failure.message,
                tone: NoticeTone.error,
                icon: Icons.error_outline_rounded,
              ),
              const SizedBox(height: Space.lg),
            ],

            if (!order.awaitsPayment)
              AppNotice(
                text:
                    order.paymentStatus == PaymentStatus.paid ||
                        order.paymentStatus == PaymentStatus.authorized
                    ? 'تم استلام الدفع بنجاح'
                    : 'لا يوجد مبلغ مستحق على هذا الطلب',
                tone: NoticeTone.success,
                icon: Icons.verified_rounded,
              )
            else if (_awaitingProvider)
              const AppNotice(
                text:
                    'أكمل الدفع في المتصفح، ثم عد إلى التطبيق. سنحدّث الحالة '
                    'تلقائياً.',
                icon: Icons.hourglass_bottom_rounded,
              ),

            if (_attempts.isNotEmpty) ...<Widget>[
              const SizedBox(height: Space.xl),
              Text(
                'محاولات الدفع',
                style: Theme.of(context).textTheme.titleSmall,
              ),
              const SizedBox(height: Space.md),
              for (final Payment attempt in _attempts)
                _AttemptRow(payment: attempt),
            ],
          ],
        ),
      ),
      bottomNavigationBar: _Bar(
        order: order,
        awaitingProvider: _awaitingProvider,
        attempts: _attempts,
        onPay: () => _pay(order),
      ),
    );
  }
}

class _Amount extends StatelessWidget {
  const _Amount({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.xl),
      decoration: BoxDecoration(
        color: colors.primarySurface,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        children: <Widget>[
          Text(
            'طلب #${order.orderNumber}',
            style: text.bodySmall?.copyWith(color: colors.onPrimarySurface),
          ),
          const SizedBox(height: Space.sm),
          PriceText(
            order.totals.total,
            style: text.headlineSmall,
            color: colors.primary,
          ),
          const SizedBox(height: Space.sm),
          Text(order.paymentMethod.label, style: text.bodySmall),
        ],
      ),
    );
  }
}

class _AttemptRow extends StatelessWidget {
  const _AttemptRow({required this.payment});

  final Payment payment;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final Color tone = switch (payment.status) {
      PaymentStatus.paid || PaymentStatus.authorized => colors.success,
      PaymentStatus.failed => colors.error,
      _ => colors.textSecondary,
    };

    // A decline is kept and shown. The alternative - a silent list - leaves the
    // customer wondering whether the first card went through after all.
    final String? reason = payment.failureMessage;

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.md),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.circle, size: 8, color: tone),
          const SizedBox(width: Space.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  '${payment.method.label} · ${payment.status.label}',
                  style: text.bodySmall?.copyWith(color: tone),
                ),
                Text(
                  formatDateTime(payment.createdAt),
                  style: text.labelSmall?.copyWith(color: colors.textTertiary),
                ),
                if (reason != null && reason.isNotEmpty)
                  Text(
                    reason,
                    style: text.labelSmall?.copyWith(color: colors.error),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({
    required this.order,
    required this.awaitingProvider,
    required this.attempts,
    required this.onPay,
  });

  final Order order;
  final bool awaitingProvider;
  final List<Payment> attempts;
  final Future<void> Function() onPay;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;

    return Container(
      padding: const EdgeInsets.all(kScreenPadding),
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.border)),
      ),
      child: SafeArea(
        top: false,
        child: order.awaitsPayment
            ? AppButton(
                label: attempts.isEmpty ? 'ادفع الآن' : 'إعادة محاولة الدفع',
                icon: order.paymentMethod.icon,
                onPressed: awaitingProvider ? null : onPay,
              )
            : AppButton(
                label: 'متابعة الطلب',
                onPressed: () async => context.go('/orders/${order.id}/placed'),
              ),
      ),
    );
  }
}
