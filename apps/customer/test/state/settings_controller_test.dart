import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/data/catalog_repository.dart';
import 'package:jack_customer/models/enums.dart';
import 'package:jack_customer/state/settings_controller.dart';

import '../support/fake_api.dart';

void main() {
  late FakeApi api;
  late SettingsController settings;

  setUp(() {
    api = FakeApi();
    settings = SettingsController(CatalogRepository(api.client));
  });

  test('the fallback is in place before anything is fetched', () {
    expect(settings.settings.allows(PaymentMethod.card), isTrue);
    expect(api.requests, isEmpty);
  });

  test('bootstrap adopts what the store says and announces it', () async {
    int notifications = 0;
    settings.addListener(() => notifications += 1);

    api.reply(<String, Object?>{
      'vat.basis_points': 1500,
      'payments.enabled_methods': <Object?>['card', 'cod'],
    });
    await settings.bootstrap();

    expect(api.requests.single.path, endsWith('/settings'));
    expect(settings.settings.allows(PaymentMethod.card), isTrue);
    expect(
      settings.settings.allows(PaymentMethod.stcPay),
      isFalse,
      reason: 'the store did not list it',
    );
    expect(notifications, 1);
    expect(api.isDrained, isTrue);
  });

  test(
    'the settings call is public - no session is needed at launch',
    () async {
      api.reply(<String, Object?>{
        'payments.enabled_methods': <Object?>['card'],
      });
      await settings.bootstrap();

      // Sent with no Authorization header at all. The VAT rate and the list of
      // payment methods are needed to render a checkout screen, which a
      // customer reaches long before they have any reason to have signed in.
      expect(api.requests.single.isAuthenticated, isFalse);
    },
  );

  test(
    'a failed fetch keeps the fallback rather than emptying the screen',
    () async {
      // "Could not load settings" over a catalogue that works perfectly well
      // without them would be the app blaming the customer's signal for nothing.
      api.replyNetworkFailure();
      await settings.bootstrap();

      expect(settings.settings.allows(PaymentMethod.card), isTrue);
      expect(settings.settings.allows(PaymentMethod.cod), isTrue);
    },
  );

  test('a server error is swallowed just as quietly', () async {
    api.replyError(500, 'INTERNAL', 'boom');
    await settings.bootstrap();

    expect(settings.settings.vatBasisPoints, 1500);
  });

  test('a store that enables nothing is reported as nothing', () async {
    // The checkout screen turns this into "no payment method available"
    // *before* an order exists, rather than a button that fails after one does.
    api.reply(<String, Object?>{'payments.enabled_methods': <Object?>[]});
    await settings.bootstrap();

    expect(settings.settings.enabledPaymentMethods, isEmpty);
  });
}
