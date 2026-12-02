import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  type Type,
} from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { WorkflowError } from '@ai-engineering-os/domain';
import type { MockCoordinator } from '@ai-engineering-os/orchestration';
import { respond } from './workflow.controller.js';
import { MockStreams } from './mock-streams.js';

const owner = { id: 'local-owner', role: 'OWNER' } as const;
function bodyObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new WorkflowError('INVALID_COMMAND', 'Simulation command contains unsupported fields.');
  return value as Record<string, unknown>;
}
export function mockController(
  mock: MockCoordinator,
  streams = new MockStreams(mock),
): Type<unknown> {
  @Controller('mock-runs')
  class MockController {
    private recovery: ReturnType<typeof setInterval> | undefined;
    onModuleInit() {
      mock.recover();
      this.recovery = setInterval(() => {
        try {
          mock.recover();
        } catch {
          /* Read routes surface unavailable storage; no state is declared successful. */
        }
      }, 1000);
      this.recovery.unref();
    }
    async onModuleDestroy() {
      if (this.recovery) clearInterval(this.recovery);
      streams.close();
      await mock.shutdown();
    }
    @Get()
    list() {
      return respond(() => mock.list());
    }
    @Post()
    create(@Body() value: unknown) {
      return respond(() => {
        const body = bodyObject(value, ['goal', 'scenario', 'requestId']);
        if (typeof body.goal !== 'string' || typeof body.requestId !== 'string')
          throw new WorkflowError(
            'INVALID_COMMAND',
            'A simulation goal and request ID are required.',
          );
        return mock.create(
          { goal: body.goal, scenario: body.scenario, requestId: body.requestId },
          owner,
        );
      });
    }
    @Get(':runId')
    view(@Param('runId') runId: string) {
      return respond(() => mock.read(runId));
    }
    @Post(':runId/cancel')
    @HttpCode(200)
    cancel(@Param('runId') runId: string, @Body() value: unknown) {
      return respond(() => {
        const body = bodyObject(value, ['expectedVersion', 'requestId']);
        if (typeof body.expectedVersion !== 'number' || typeof body.requestId !== 'string')
          throw new WorkflowError('INVALID_COMMAND', 'A version and request ID are required.');
        return mock
          .cancel(
            runId,
            { expectedVersion: body.expectedVersion, requestId: body.requestId },
            owner,
          )
          .catch((error) =>
            respond(() => {
              throw error;
            }),
          );
      });
    }
    @Post(':runId/report')
    reportWrite(@Param('runId') runId: string, @Body() value: unknown) {
      return respond(() => {
        bodyObject(value, []);
        mock.submitReport(runId, owner);
      });
    }
    @Get(':runId/report')
    report(@Param('runId') runId: string, @Res() response: ServerResponse) {
      respond(() => {
        const artifact = mock.report(runId);
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader(
          'Content-Disposition',
          `attachment; filename="${runId}.mock-report.json"`,
        );
        response.setHeader('X-Artifact-SHA256', artifact.sha256);
        response.end(JSON.stringify(artifact.content));
      });
    }
    @Get(':runId/stream')
    stream(
      @Param('runId') runId: string,
      @Query('afterSeq') after: unknown,
      @Req() request: IncomingMessage,
      @Res() response: ServerResponse,
    ) {
      respond(() => streams.open(runId, after, request, response));
    }
  }
  return MockController;
}
