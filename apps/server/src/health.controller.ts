import { Controller, Get } from '@nestjs/common';
import { API_SERVICE, APP_VERSION, type HealthResponse } from '@ai-engineering-os/shared';

@Controller('health')
export class HealthController {
  @Get()
  health(): HealthResponse {
    return { status: 'ok', service: API_SERVICE, version: APP_VERSION, milestone: 'M0-02' };
  }
}
