import { Module } from '@nestjs/common';

import { AppConfig } from '../config/config.module';
import { MockPaymentProvider } from './providers/mock.provider';
import { MoyasarPaymentProvider } from './providers/moyasar.provider';
import { PAYMENT_PROVIDER } from './providers/payment-provider';
import { PaymentsController } from './payments.controller';
import { PaymentsManageController } from './payments.manage.controller';
import { PaymentsService } from './payments.service';
import { PaymentsWebhookController } from './payments.webhook.controller';

/**
 * Payments: starting a charge, hearing back from the provider, giving money back.
 *
 * Which provider is in use is decided once, here, from the environment. Nothing
 * downstream knows whether it is talking to Moyasar or to the mock, which is
 * what keeps the money rules testable without a sandbox account.
 */
@Module({
  controllers: [PaymentsWebhookController, PaymentsManageController, PaymentsController],
  providers: [
    PaymentsService,
    MockPaymentProvider,
    MoyasarPaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [AppConfig, MockPaymentProvider, MoyasarPaymentProvider],
      useFactory: (
        config: AppConfig,
        mock: MockPaymentProvider,
        moyasar: MoyasarPaymentProvider,
      ) => (config.get('PAYMENT_PROVIDER') === 'moyasar' ? moyasar : mock),
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
