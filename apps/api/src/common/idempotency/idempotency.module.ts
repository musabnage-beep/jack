import { Global, Module } from '@nestjs/common';

import { IdempotencyService } from './idempotency.service';

/** Global: any unsafe endpoint may need to be made retry-safe. */
@Global()
@Module({
  providers: [IdempotencyService],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
