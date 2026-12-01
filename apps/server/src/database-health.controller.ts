import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import type { DatabaseHealthResponse } from '@ai-engineering-os/shared';
import { readDatabaseHealth, type DatabaseScope } from '@ai-engineering-os/db';

export function databaseHealthController(scope: DatabaseScope) {
  @Controller('health/database')
  class DatabaseHealthController {
    @Get()
    health(): DatabaseHealthResponse {
      const result = readDatabaseHealth(scope);
      if (result.status !== 'ready') throw new ServiceUnavailableException(result);
      return result;
    }
  }
  return DatabaseHealthController;
}
