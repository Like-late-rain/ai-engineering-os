import { Body, Controller, Get, HttpCode, HttpException, Param, Post, Query } from '@nestjs/common';
import { WorkflowError, type TransitionRequest } from '@ai-engineering-os/domain';
import type { WorkflowService } from '@ai-engineering-os/orchestration';

const statusByCode = {
  INVALID_COMMAND: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  INVALID_TRANSITION: 409,
  VERSION_CONFLICT: 409,
  PRECONDITION_FAILED: 409,
  REQUEST_CONFLICT: 409,
  STORAGE_UNAVAILABLE: 503,
} as const;
const owner = { id: 'local-owner', role: 'OWNER' } as const;
function command(body: unknown): TransitionRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new WorkflowError('INVALID_COMMAND', 'A JSON command object is required.');
  const value = body as Record<string, unknown>;
  if (
    Object.keys(value).some(
      (key) => !['action', 'expectedVersion', 'requestId', 'reason'].includes(key),
    ) ||
    typeof value.action !== 'string' ||
    typeof value.expectedVersion !== 'number' ||
    typeof value.requestId !== 'string' ||
    (value.reason !== undefined && typeof value.reason !== 'string')
  )
    throw new WorkflowError(
      'INVALID_COMMAND',
      'Only action, expectedVersion, requestId and an optional reason are accepted.',
    );
  return {
    action: value.action,
    expectedVersion: value.expectedVersion,
    requestId: value.requestId,
    ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
  };
}
function integer(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value))
    throw new WorkflowError('INVALID_COMMAND', 'Pagination must be numeric.');
  return Number(value);
}
export function respond<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof HttpException) throw error;
    if (error instanceof WorkflowError)
      throw new HttpException(
        { code: error.code, message: error.message },
        statusByCode[error.code],
      );
    throw new HttpException(
      { code: 'STORAGE_UNAVAILABLE', message: 'The workflow request could not be completed.' },
      503,
    );
  }
}
export function workflowController(service: WorkflowService) {
  @Controller('runs')
  class WorkflowController {
    @Get(':runId')
    view(@Param('runId') runId: string) {
      return respond(() => service.read(runId));
    }
    @Get(':runId/events')
    events(
      @Param('runId') runId: string,
      @Query('afterSeq') afterSeq: unknown,
      @Query('limit') limit: unknown,
    ) {
      return respond(() => service.read(runId, integer(afterSeq, 0), integer(limit, 100)).events);
    }
    @Get(':runId/tasks')
    tasks(@Param('runId') runId: string) {
      return respond(() => service.read(runId).tasks);
    }
    @Post(':runId/actions')
    @HttpCode(200)
    action(@Param('runId') runId: string, @Body() body: unknown) {
      return respond(() => service.applyRun(runId, command(body), owner));
    }
  }
  return WorkflowController;
}
