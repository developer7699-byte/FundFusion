import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { assertOtpConfig } from './auth/v1/email-otp.service';
import { platformConfig } from './config/platform.config';

async function bootstrap() {
  // Before the container, so a misconfigured deployment never reaches the
  // point of serving a request with a fixed sign-in code.
  assertOtpConfig();

  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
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

  const swagger = new DocumentBuilder()
    .setTitle(`${platformConfig().platformName} API`)
    .setDescription(
      'Prototype REST API. All monetary operations are simulated. Not a licensed payments or VDA platform.',
    )
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(
    'api/docs',
    app,
    SwaggerModule.createDocument(app, swagger),
  );

  await app.listen(Number(process.env.PORT ?? 3001));
}

void bootstrap();
