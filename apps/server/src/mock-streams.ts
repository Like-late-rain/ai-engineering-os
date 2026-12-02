import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpException } from '@nestjs/common';
import { WorkflowError } from '@ai-engineering-os/domain';
import type { MockCoordinator } from '@ai-engineering-os/orchestration';

function cursor(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new WorkflowError('INVALID_COMMAND', 'Event cursor must be a nonnegative safe integer.');
  return Number(value);
}
export class MockStreams {
  private readonly clients = new Set<() => void>();
  constructor(
    private readonly mock: MockCoordinator,
    private readonly intervalMs = 200,
  ) {}
  open(runId: string, afterSeq: unknown, request: IncomingMessage, response: ServerResponse) {
    let after = Math.max(cursor(afterSeq), cursor(request.headers['last-event-id']));
    const view = this.mock.read(runId);
    if (after > view.lastSeq)
      throw new WorkflowError('INVALID_COMMAND', 'The event cursor is ahead of this simulation.');
    if (this.clients.size >= 4)
      throw new HttpException(
        { code: 'STREAM_LIMIT', message: 'Too many local event streams.' },
        429,
      );
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    response.write('retry: 1000\n\n');
    let closed = false;
    let ticks = 0;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      this.clients.delete(close);
      response.off('close', close);
      response.end();
    };
    const poll = () => {
      if (closed) return;
      try {
        const events = this.mock.events(runId, after);
        for (const event of events) {
          const accepted = response.write(
            `id: ${event.seq}\nevent: workflow\ndata: ${JSON.stringify(event)}\n\n`,
          );
          after = event.seq;
          if (!accepted) {
            close();
            return;
          }
        }
        if (++ticks % 25 === 0 && !response.write(': keep-alive\n\n')) close();
      } catch {
        response.write('event: stream_error\ndata: {"code":"STREAM_UNAVAILABLE"}\n\n');
        close();
      }
    };
    const timer = setInterval(poll, this.intervalMs);
    timer.unref();
    this.clients.add(close);
    response.once('close', close);
    poll();
  }
  close() {
    for (const close of [...this.clients]) close();
  }
  get size() {
    return this.clients.size;
  }
}
