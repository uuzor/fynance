import { Global, Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller.js';
import { ObservabilityService } from './observability.service.js';

@Global()
@Module({
  controllers: [MetricsController],
  providers: [ObservabilityService],
  exports: [ObservabilityService],
})
export class ObservabilityModule {}
