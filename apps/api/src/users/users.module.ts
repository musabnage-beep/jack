import { Module } from '@nestjs/common';

import { UsersController } from './users.controller';
import { UsersService } from './users.service';

/**
 * `AuthService` is reached through the global AuthModule, so password hashing
 * here is the same code path that verifies a login. A second hasher configured
 * slightly differently would mint credentials that cannot be used.
 */
@Module({
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
