import '../core/api/api_client.dart';
import '../core/config/env.dart';
import '../models/enums.dart';
import '../models/json.dart';
import '../models/payment.dart';

class PaymentRepository {
  const PaymentRepository(this._api);

  final ApiClient _api;

  /// Starts a payment attempt against an order that already exists.
  ///
  /// There is no amount here. What is owed is whatever the order says is owed,
  /// and a client able to name its own figure could pay one riyal for a
  /// hundred-riyal basket.
  ///
  /// [method] is an override, not a repeat: a customer who chose `card` at
  /// checkout may reach this screen and pay with Apple Pay. Omitting it uses
  /// what the order recorded.
  ///
  /// Like checkout, [idempotencyKey] belongs to the *attempt*, not to this
  /// call - a retry that minted a fresh key would be a second charge.
  Future<PaymentIntent> createIntent({
    required String orderId,
    required String idempotencyKey,
    PaymentMethod? method,
    String returnUrl = Env.paymentReturnUrl,
  }) async => PaymentIntent.fromJson(
    asObject(
      await _api.post(
        '/orders/$orderId/payments',
        idempotencyKey: idempotencyKey,
        body: <String, Object?>{
          if (method != null) 'method': method.wire,
          'returnUrl': returnUrl,
        },
      ),
    ),
  );

  /// Every attempt made against this order, newest last.
  ///
  /// Declines are kept rather than erased: after a refused card the order is
  /// still payable, and the customer is owed the difference between "your card
  /// was declined" and silence.
  Future<List<Payment>> list(String orderId) async =>
      asList(await _api.get('/orders/$orderId/payments'), Payment.fromJson);
}
