import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/models/settings.dart';

void main() {
  group('StoreSettings', () {
    test('reads the dotted keys the settings store actually sends', () {
      final StoreSettings settings = StoreSettings.fromJson(<String, Object?>{
        'currency.code': 'SAR',
        'support.phone': '+966920000000',
        'support.email': 'support@jackmarket.sa',
        'vat.prices_include_vat': true,
        'vat.basis_points': 1500,
        'payments.enabled_methods': <Object?>['cod', 'card', 'apple_pay'],
        'orders.cancellation_window_minutes': 15,
      });

      expect(settings.vatBasisPoints, 1500);
      expect(settings.pricesIncludeVat, isTrue);
      expect(settings.currency, 'SAR');
      expect(settings.supportPhone, '+966920000000');
      expect(settings.cancellationWindowMinutes, 15);
      expect(settings.enabledPaymentMethods, <PaymentMethod>{
        PaymentMethod.cod,
        PaymentMethod.card,
        PaymentMethod.applePay,
      });
    });

    test('a method this app has never heard of is dropped, not guessed', () {
      // `PaymentMethod.parse` falls back to `cod`, which here would turn a
      // future "tabby" into an offer of cash on delivery.
      final StoreSettings settings = StoreSettings.fromJson(<String, Object?>{
        'payments.enabled_methods': <Object?>['card', 'tabby', 7, null],
      });
      expect(settings.enabledPaymentMethods, <PaymentMethod>{
        PaymentMethod.card,
      });
    });

    test('allows answers the question the checkout screen asks', () {
      final StoreSettings settings = StoreSettings.fromJson(<String, Object?>{
        'payments.enabled_methods': <Object?>['card', 'cod'],
      });
      expect(settings.allows(PaymentMethod.card), isTrue);
      expect(settings.allows(PaymentMethod.stcPay), isFalse);
    });

    test('a store that lists nothing enables nothing', () {
      // Not the same as "settings never loaded", which is the fallback below.
      // An empty list is the admin saying so, and inventing methods here would
      // put a button on screen that is certain to be refused.
      expect(
        StoreSettings.fromJson(<String, Object?>{
          'payments.enabled_methods': <Object?>[],
        }).enabledPaymentMethods,
        isEmpty,
      );
    });

    test('the fallback is usable rather than empty', () {
      // Launching in a lift must not produce a checkout screen with no way to
      // pay. A method that turns out to be off is refused at the point of
      // paying, which is a far better outcome than no buttons at all.
      const StoreSettings fallback = StoreSettings.fallback();
      expect(fallback.vatBasisPoints, 1500);
      expect(fallback.pricesIncludeVat, isTrue);
      expect(fallback.currency, 'SAR');
      expect(fallback.allows(PaymentMethod.card), isTrue);
      expect(fallback.allows(PaymentMethod.cod), isTrue);
      expect(
        fallback.allows(PaymentMethod.wallet),
        isFalse,
        reason: 'there is no way to fund a wallet in this app',
      );
    });

    test('defaults hold when the store has said nothing', () {
      final StoreSettings empty = StoreSettings.fromJson(<String, Object?>{});
      expect(empty.vatBasisPoints, 1500);
      expect(empty.pricesIncludeVat, isTrue);
      expect(empty.currency, 'SAR');
      expect(empty.supportPhone, isNull);
      expect(empty.cancellationWindowMinutes, 0);
    });
  });
}
