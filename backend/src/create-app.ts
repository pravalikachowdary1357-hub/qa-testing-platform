import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { DEFAULT_RATE_RULES, createRateLimiter, securityHeaders } from './common/hardening.middleware';
import { workflow2Gate } from './common/workflow2-gate.middleware';

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim());
  // Behind a proxy (Render, Vercel) the client address comes from X-Forwarded-For.
  if (process.env.TRUST_PROXY !== 'off') app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(createRateLimiter(DEFAULT_RATE_RULES));
  app.use(workflow2Gate());
  app.enableCors({ origin: corsOrigins });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  return app;
}
