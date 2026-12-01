import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { allowsLocalRequest, type LocalConfig } from '@ai-engineering-os/shared';
import { HealthController } from './health.controller.js';
import { databaseHealthController } from './database-health.controller.js';
import { fileURLToPath } from 'node:url';
import type { DatabaseScope } from '@ai-engineering-os/db';

export async function createApplication(
  config: LocalConfig,
  databaseScope: DatabaseScope = {
    repositoryRoot: fileURLToPath(new URL('../../../', import.meta.url)),
    databaseUrl: process.env.DATABASE_URL,
  },
): Promise<INestApplication> {
  @Module({ controllers: [HealthController, databaseHealthController(databaseScope)] })
  class AppModule {}
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (
      !allowsLocalRequest(
        {
          host: request.headers.host,
          origin: request.headers.origin,
          fetchSite: request.headers['sec-fetch-site'],
          localPort: request.socket.localPort,
        },
        config,
      )
    ) {
      response.writeHead(403, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Local request rejected.' }));
      return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method ?? '')) {
      response.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' });
      response.end();
      return;
    }
    next();
  });
  app.enableCors({
    origin: [config.webOrigin, config.apiOrigin],
    methods: ['GET', 'HEAD', 'OPTIONS'],
    credentials: false,
  });
  return app;
}
