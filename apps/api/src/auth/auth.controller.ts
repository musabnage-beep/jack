import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ERROR_CODES,
  changePasswordSchema,
  completeCustomerProfileSchema,
  refreshTokenSchema,
  requestOtpSchema,
  staffLoginSchema,
  verifyOtpSchema,
  type AuthSession,
  type AuthUser,
  type ChangePasswordInput,
  type CompleteCustomerProfileInput,
  type RefreshTokenInput,
  type RequestOtpInput,
  type StaffLoginInput,
  type VerifyOtpInput,
} from '@jack/contracts';
import type { Request, Response } from 'express';

import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { zodBody } from '../common/validation/zod.pipe';
import { AuthService, toAuthUser } from './auth.service';
import { TokenService } from './token.service';
import { CurrentUser, Public } from './decorators';
import type { RequestUser } from './auth.types';

/**
 * Browsers keep the refresh token in an httpOnly cookie so no script can read it.
 * Clients with no cookie jar receive it in the body instead.
 */
const REFRESH_COOKIE = 'jm_refresh';

/**
 * Clients that hold the refresh token themselves rather than relying on a cookie.
 *
 * `mobile` is the Flutter app; `server` is a dashboard's Next.js backend, which
 * calls this API from its own process and keeps the token where no browser
 * script can reach it. Granting a second name costs nothing in safety - the
 * cookie is `sameSite=strict` and scoped to `/api/v1/auth`, so a page on another
 * origin could never have used it anyway, and either client only ever receives
 * the token it just earned.
 */
const BODY_TOKEN_CLIENTS: readonly string[] = ['mobile', 'server'];

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  /* ------------------------------- customer ------------------------------- */

  @Public()
  @Post('otp/request')
  @HttpCode(HttpStatus.OK)
  async requestOtp(
    @Body(zodBody(requestOtpSchema)) body: RequestOtpInput,
  ): Promise<{ expiresAt: string }> {
    const { expiresAt } = await this.auth.requestOtp(body.phone, body.purpose);
    return { expiresAt: expiresAt.toISOString() };
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body(zodBody(verifyOtpSchema)) body: VerifyOtpInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSession & { isNewAccount: boolean }> {
    const session = await this.auth.verifyOtp(body.phone, 'login', body.code, contextFrom(request));

    return this.respondWithSession(session, request, response);
  }

  /* -------------------------------- staff --------------------------------- */

  @Public()
  @Post('staff/login')
  @HttpCode(HttpStatus.OK)
  async staffLogin(
    @Body(zodBody(staffLoginSchema)) body: StaffLoginInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSession> {
    const session = await this.auth.staffLogin(body.email, body.password, contextFrom(request));
    return this.respondWithSession(session, request, response);
  }

  /* -------------------------------- tokens -------------------------------- */

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body(zodBody(refreshTokenSchema)) body: RefreshTokenInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSession> {
    const presented = body.refreshToken ?? cookieToken(request);

    if (presented === undefined) {
      throw AppException.unauthorized(ERROR_CODES.TOKEN_INVALID, 'No refresh token supplied');
    }

    const issued = await this.tokens.rotate(presented, contextFrom(request));

    return this.respondWithSession(
      {
        user: toAuthUser(issued.user),
        tokens: {
          accessToken: issued.accessToken,
          refreshToken: issued.refreshToken,
          expiresIn: issued.expiresIn,
          tokenType: 'Bearer',
        },
      },
      request,
      response,
    );
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body(zodBody(refreshTokenSchema)) body: RefreshTokenInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const presented = body.refreshToken ?? cookieToken(request);

    // Logging out is always "successful" - an unknown token simply has nothing
    // to revoke, and saying so would confirm which tokens exist.
    if (presented !== undefined) {
      await this.tokens.revoke(presented);
    }

    response.clearCookie(REFRESH_COOKIE, cookieOptions(request));
  }

  /* -------------------------------- profile ------------------------------- */

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() current: RequestUser): Promise<AuthUser> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    return toAuthUser(user);
  }

  @ApiBearerAuth()
  @Post('me/profile')
  @HttpCode(HttpStatus.OK)
  completeProfile(
    @CurrentUser() current: RequestUser,
    @Body(zodBody(completeCustomerProfileSchema)) body: CompleteCustomerProfileInput,
  ): Promise<AuthUser> {
    return this.auth.completeProfile(current.id, {
      fullName: body.fullName,
      // Forwarded verbatim: `undefined` and `null` mean different things here.
      ...(body.email === undefined ? {} : { email: body.email }),
      locale: body.locale,
    });
  }

  @ApiBearerAuth()
  @Post('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @CurrentUser() current: RequestUser,
    @Body(zodBody(changePasswordSchema)) body: ChangePasswordInput,
  ): Promise<void> {
    await this.auth.changePassword(
      current.id,
      current.sessionId,
      body.currentPassword,
      body.newPassword,
    );
  }

  /**
   * A customer closing their own account.
   *
   * Lives on `auth` rather than `users` because the only thing it needs is the
   * caller's own identity, and `DELETE /users/:id` next door is a dashboard
   * action that takes an actor and a target. There is no body and no confirming
   * token: the confirmation belongs in the app, where the person can read what
   * they are about to lose, and a typed password would not help an account whose
   * only credential is an OTP sent to a phone already in the caller's hand.
   */
  @ApiBearerAuth()
  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAccount(
    @CurrentUser() current: RequestUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.deleteOwnAccount(current.id);

    // The service revokes the sessions server-side; this drops the browser's
    // copy too, so a dashboard is not left holding a token it would present
    // once more and be refused.
    response.clearCookie(REFRESH_COOKIE, cookieOptions(request));
  }

  /* -------------------------------- helpers ------------------------------- */

  private respondWithSession<T extends AuthSession>(
    session: T,
    request: Request,
    response: Response,
  ): T {
    const refreshToken = session.tokens.refreshToken;

    if (!holdsOwnToken(request) && refreshToken !== undefined) {
      response.cookie(REFRESH_COOKIE, refreshToken, cookieOptions(request));
      // Withhold it from the body so browser JavaScript can never read it.
      return { ...session, tokens: { ...session.tokens, refreshToken: undefined } };
    }

    return session;
  }
}

/** Cookie-less clients identify themselves so they receive the token in the body. */
function holdsOwnToken(request: Request): boolean {
  const client = request.headers['x-client'];
  return typeof client === 'string' && BODY_TOKEN_CLIENTS.includes(client);
}

function cookieToken(request: Request): string | undefined {
  return (request.cookies as Record<string, string | undefined> | undefined)?.[REFRESH_COOKIE];
}

function cookieOptions(request: Request): {
  httpOnly: true;
  sameSite: 'strict';
  secure: boolean;
  path: string;
} {
  return {
    httpOnly: true,
    sameSite: 'strict',
    // Secure cookies are dropped by browsers over plain http on localhost.
    secure: request.protocol === 'https',
    path: '/api/v1/auth',
  };
}

function contextFrom(request: Request): { userAgent?: string; ipAddress?: string } {
  const userAgent = request.headers['user-agent'];
  return {
    ...(typeof userAgent === 'string' ? { userAgent } : {}),
    ...(request.ip !== undefined ? { ipAddress: request.ip } : {}),
  };
}
