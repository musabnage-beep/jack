import 'enums.dart';
import 'json.dart';

/// Store-wide values the admin controls, read before anyone signs in.
///
/// The keys are dotted because this endpoint exposes the settings *store*
/// rather than a hand-written DTO: `vat.basis_points` is the row's name, and
/// renaming it on the way out would put a translation layer between the admin
/// screen that writes a value and the app that reads it.
///
/// [enabledPaymentMethods] is the reason this type exists. An admin who turns
/// STC Pay off must not leave the checkout screen still offering it: the button
/// would work all the way to `POST /orders/:id/payments` and then fail with
/// `PAYMENT_METHOD_UNAVAILABLE`, after the order was already placed.
class StoreSettings {
  const StoreSettings({
    required this.vatBasisPoints,
    required this.pricesIncludeVat,
    required this.currency,
    required this.supportPhone,
    required this.supportEmail,
    required this.enabledPaymentMethods,
    required this.cancellationWindowMinutes,
  });

  /// What the app assumes when the settings call has not answered yet, or
  /// failed.
  ///
  /// Every method is offered rather than none. A customer who opened the app in
  /// a lift should reach a checkout screen with buttons on it; if one of them is
  /// switched off server-side they are told so at the point of paying, which is
  /// a far better outcome than a screen with no way to pay at all.
  const StoreSettings.fallback()
    : vatBasisPoints = 1500,
      pricesIncludeVat = true,
      currency = 'SAR',
      supportPhone = null,
      supportEmail = null,
      enabledPaymentMethods = const <PaymentMethod>{
        PaymentMethod.card,
        PaymentMethod.applePay,
        PaymentMethod.stcPay,
        PaymentMethod.cod,
      },
      cancellationWindowMinutes = 0;

  factory StoreSettings.fromJson(Map<String, Object?> json) => StoreSettings(
    vatBasisPoints: json.integerOr('vat.basis_points', 1500),
    pricesIncludeVat: json.boolean('vat.prices_include_vat', fallback: true),
    currency: json.strOrNull('currency.code') ?? 'SAR',
    supportPhone: json.strOrNull('support.phone'),
    supportEmail: json.strOrNull('support.email'),
    // An unknown wire value is dropped rather than parsed. `PaymentMethod.parse`
    // falls back to `cod`, which here would turn a method this app has never
    // heard of into an offer of cash on delivery.
    enabledPaymentMethods: <PaymentMethod>{
      for (final String wire in json.strings('payments.enabled_methods'))
        for (final PaymentMethod method in PaymentMethod.values)
          if (method.wire == wire) method,
    },
    cancellationWindowMinutes: json.integerOr(
      'orders.cancellation_window_minutes',
      0,
    ),
  );

  final int vatBasisPoints;
  final bool pricesIncludeVat;
  final String currency;
  final String? supportPhone;
  final String? supportEmail;

  /// What the store will actually accept. `wallet` is never in here in
  /// practice, and the app omits it regardless: there is no way to fund one.
  final Set<PaymentMethod> enabledPaymentMethods;

  /// How long after placing an order the customer may still cancel it. The
  /// server enforces this; the app only uses it to avoid offering a button that
  /// is certain to be refused.
  final int cancellationWindowMinutes;

  bool allows(PaymentMethod method) => enabledPaymentMethods.contains(method);
}
