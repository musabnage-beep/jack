import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { AppConfig } from '../config/config.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DevOtpTransport, OtpTransport } from './otp.transport';
import { OtpService } from './otp.service';
import { PrincipalService } from './principal.service';
import { TokenService } from './token.service';

/**
 * Global because every feature module's routes are protected by the guards
 * registered in AppModule, which resolve TokenService from this module.
 */
@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    PrincipalService,
    OtpService,
    {
      provide: OtpTransport,
      inject: [AppConfig],
      useFactory: (config: AppConfig): OtpTransport => {
        switch (config.get('OTP_TRANSPORT')) {
          case 'dev':
            return new DevOtpTransport();
          case 'twilio':
            // Deliberately fails at boot rather than silently logging codes to
            // stdout on a production deployment.
            throw new Error('OTP_TRANSPORT=twilio is not implemented yet.');
        }
      },
    },
  ],
  exports: [AuthService, TokenService, PrincipalService],
})
export class AuthModule {}
