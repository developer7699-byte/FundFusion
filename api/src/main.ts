import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { assertOtpConfig } from './auth/v1/email-otp.service';
import { shouldMountDocs } from './common/docs';
import { trustProxyHops } from './common/trust-proxy';
import { platformConfig } from './config/platform.config';

async function bootstrap() {
  // Before the container, so a misconfigured deployment never reaches the
  // point of serving a request with a fixed sign-in code.
  assertOtpConfig();

  // `rawBody: true` keeps the untouched request bytes on `req.rawBody`, which
  // is the only thing `WebhookSignatureGuard` can verify: the engine signs
  // bytes, and re-serializing a parsed body produces a different byte string
  // for the same JSON. Without this every fulfilment callback is refused and
  // orders settle by the slower polling sweep instead.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  app.setGlobalPrefix('api');

  // The rate limiter buckets by client IP, which behind a proxy is only
  // recoverable from X-Forwarded-For — and only trustworthy to a known
  // number of hops (PRD §13.5).
  const hops = trustProxyHops();
  if (hops > 0) app.set('trust proxy', hops);
  app.enableCors({
    origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  /**
   * Not in production (PRD §13.5).
   *
   * The routes behind it are guarded, but the document is a map of the
   * attack surface — every admin route, every body shape, every header a
   * money operation expects — served to anyone who asks. It is a
   * development aid, so it is mounted where development happens.
   */
  if (shouldMountDocs()) {
    const swagger = new DocumentBuilder()
      .setTitle(`${platformConfig().platformName} API`)
      .setDescription(
        'The v1 engine. Money moves on a double-entry ledger against BSC testnet; every money operation requires an Idempotency-Key. Not a licensed payments or VDA platform.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup(
      'api/docs',
      app,
      SwaggerModule.createDocument(app, swagger),
    );
  }

  await app.listen(Number(process.env.PORT ?? 3001));
}

void bootstrap();
