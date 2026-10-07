import 'enums.dart';
import 'json.dart';

/// The server's answer to "start paying for this order".
///
/// There is no amount in the *request* that produces this - the figure comes
/// from the order. A client that could name its own price could pay one riyal
/// for a hundred-riyal basket.
///
/// [publishableKey] is safe to hold: it is the provider's public, scoped,
/// rotatable key for tokenising a card on the device. The secret key never
/// leaves the server, and this app never sees it.
class PaymentIntent {
  const PaymentIntent({
    required this.paymentId,
    required this.orderId,
    required this.method,
    required this.amount,
    required this.currency,
    required this.provider,
    required this.status,
    required this.redirectUrl,
    required this.publishableKey,
  });

  factory PaymentIntent.fromJson(Map<String, Object?> json) => PaymentIntent(
    paymentId: json.str('paymentId'),
    orderId: json.str('orderId'),
    method: PaymentMethod.parse(json.str('method')),
    amount: json.integer('amount'),
    currency: json.strOrNull('currency') ?? 'SAR',
    provider: json.strOrNull('provider') ?? '',
    status: PaymentStatus.parse(json.str('status')),
    redirectUrl: json.strOrNull('redirectUrl'),
    publishableKey: json.strOrNull('publishableKey'),
  );

  final String paymentId;
  final String orderId;
  final PaymentMethod method;

  /// Halalas, read from the order.
  final int amount;
  final String currency;
  final String provider;
  final PaymentStatus status;

  /// Where to send the customer for 3-D Secure. Null when the provider settled
  /// without one.
  final String? redirectUrl;

  final String? publishableKey;

  bool get needsRedirect => redirectUrl != null && redirectUrl!.isNotEmpty;
}

/// One attempt at paying, successful or not.
///
/// A failed attempt is kept rather than erased: the order stays *payable* after
/// a decline, and the customer is entitled to see that the first card was
/// refused rather than wonder whether it silently went through.
class Payment {
  const Payment({
    required this.id,
    required this.orderId,
    required this.method,
    required this.status,
    required this.amount,
    required this.currency,
    required this.provider,
    required this.providerPaymentId,
    required this.failureCode,
    required this.failureMessage,
    required this.authorizedAt,
    required this.paidAt,
    required this.failedAt,
    required this.createdAt,
  });

  factory Payment.fromJson(Map<String, Object?> json) => Payment(
    id: json.str('id'),
    orderId: json.str('orderId'),
    method: PaymentMethod.parse(json.str('method')),
    status: PaymentStatus.parse(json.str('status')),
    amount: json.integer('amount'),
    currency: json.strOrNull('currency') ?? 'SAR',
    provider: json.strOrNull('provider') ?? '',
    providerPaymentId: json.strOrNull('providerPaymentId'),
    failureCode: json.strOrNull('failureCode'),
    failureMessage: json.strOrNull('failureMessage'),
    authorizedAt: json.dateTimeOrNull('authorizedAt'),
    paidAt: json.dateTimeOrNull('paidAt'),
    failedAt: json.dateTimeOrNull('failedAt'),
    createdAt: json.dateTime('createdAt'),
  );

  final String id;
  final String orderId;
  final PaymentMethod method;
  final PaymentStatus status;
  final int amount;
  final String currency;
  final String provider;
  final String? providerPaymentId;
  final String? failureCode;
  final String? failureMessage;
  final DateTime? authorizedAt;
  final DateTime? paidAt;
  final DateTime? failedAt;
  final DateTime createdAt;

  bool get isSettled =>
      status == PaymentStatus.paid || status == PaymentStatus.authorized;
}
