import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import pinoHttp from 'pino-http';

import { AppModule } from './app.module';
import { AppConfig } from './config/config.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { RealtimeIoAdapter } from './realtime/realtime.adapter';

async function bootstrap(): Promise<void> {
  // rawBody keeps the exact bytes of each request alongside the parsed body.
  // A webhook signature is computed over what was sent, and re-serialising the
  // parsed object would produce a different string and fail a valid signature.
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get(AppConfig);
  const logger = new Logger('Bootstrap');

  app.use(helmet());
  app.use(cookieParser());
  app.use(
    pinoHttp({
      level: config.get('LOG_LEVEL'),
      // The middleware has already guaranteed this header exists.
      genReqId: (req) => (req.headers['x-request-id'] as string | undefined) ?? '',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          'req.body.password',
          'req.body.otp',
        ],
        remove: true,
      },
      // Health checks would otherwise drown out real traffic.
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health') === true },
    }),
  );

  // The legal pages are excluded because that URL is typed by people and
  // printed in an App Store listing, where `/api/v1/legal/privacy` reads like
  // something that leaked out of a backend. Everything else is versioned.
  app.setGlobalPrefix('api/v1', { exclude: ['legal/privacy'] });

  const origins = config.get('CORS_ORIGINS');
  app.enableCors({
    // An explicit allowlist in every environment; `true` would reflect any origin.
    origin: origins.length > 0 ? origins : ['http://localhost:3000', 'http://localhost:3001'],
    credentials: true,
  });

  // The socket server carries the same origin allowlist and, when Redis is
  // configured, shares its rooms with the other instances. It must be installed
  // before `listen`, which is when the HTTP server the sockets attach to is made.
  app.useWebSocketAdapter(new RealtimeIoAdapter(app));

  // Request validation is Zod-based via ZodValidationPipe, so the schemas in
  // @jack/contracts stay the single source of truth shared with the clients.
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (!config.isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Jack Market API')
        .setDescription('Customer app, employee dashboard and admin dashboard backend.')
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = config.get('API_PORT');
  await app.listen(port);
  logger.log(`API listening on http://localhost:${port}/api/v1`);
}

void bootstrap();
