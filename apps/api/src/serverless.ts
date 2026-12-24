import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { AppConfig } from './config/config.module';

/**
 * The API as a serverless function.
 *
 * This is `main.ts` minus the two things a serverless platform cannot give it:
 * `listen` (the platform owns the socket) and the Socket.IO adapter (a function
 * is torn down between requests, so it cannot hold an open connection). Live
 * driver tracking therefore does not work on this deployment; every HTTP route
 * does. Everything else - the global prefix, the CORS allowlist, helmet, the
 * cookie parser and the exception filter - is kept identical so a request gets
 * the same treatment here as it does on a long-running server.
 *
 * `pino-http` is left out: the platform already captures stdout per invocation,
 * and its per-request setup is pure cold-start cost here.
 */
let cached: Promise<Express> | undefined;

async function create(): Promise<Express> {
  // rawBody keeps the exact bytes of each request alongside the parsed body, so
  // a webhook signature is verified against what was actually sent.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = app.get(AppConfig);

  app.use(helmet());
  app.use(cookieParser());

  app.setGlobalPrefix('api/v1', { exclude: ['legal/privacy'] });

  const origins = config.get('CORS_ORIGINS');
  app.enableCors({
    origin: origins.length > 0 ? origins : ['http://localhost:3000', 'http://localhost:3001'],
    credentials: true,
  });

  app.useGlobalFilters(new AllExceptionsFilter());

  await app.init();

  // The Express app Nest built for itself. Taking it from the adapter rather
  // than passing one in keeps `express` out of this package's dependencies -
  // it only ever arrives as a transitive dependency of platform-express.
  return app.getHttpAdapter().getInstance() as Express;
}

/**
 * Built once per warm instance. Rebuilding Nest on every request would add the
 * whole module graph to every response time.
 */
export function bootstrapServerless(): Promise<Express> {
  cached ??= create();
  return cached;
}
