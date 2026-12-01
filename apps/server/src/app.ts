import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  allowsLocalRequest,
  workflowPostStatus,
  type LocalConfig,
} from '@ai-engineering-os/shared';
import { HealthController } from './health.controller.js';
import { databaseHealthController } from './database-health.controller.js';
import { fileURLToPath } from 'node:url';
import { createWorkflowStore, type DatabaseScope } from '@ai-engineering-os/db';
import { WorkflowService } from '@ai-engineering-os/orchestration';
import { randomUUID } from 'node:crypto';
import { workflowController } from './workflow.controller.js';

export async function createApplication(
  config: LocalConfig,
  databaseScope: DatabaseScope = {
    repositoryRoot: fileURLToPath(new URL('../../../', import.meta.url)),
    databaseUrl: process.env.DATABASE_URL,
  },
  workflow = new WorkflowService({
    store: createWorkflowStore(databaseScope),
    now: Date.now,
    newId: randomUUID,
  }),
): Promise<INestApplication> {
  @Module({
    controllers: [
      HealthController,
      databaseHealthController(databaseScope),
      workflowController(workflow),
    ],
  })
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
      const status =
        request.method === 'POST'
          ? workflowPostStatus(
              request.url ?? '',
              request.headers.origin,
              request.headers['content-type'],
              config,
            )
          : 405;
      if (status !== 200) {
        response.writeHead(status);
        response.end();
        return;
      }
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
