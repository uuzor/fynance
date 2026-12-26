import { Controller, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { AlertsService } from './alerts.service.js';

@Controller('alerts')
@UseGuards(OrgGuard)
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  /** Manual sweep. Ingest paths call the same evaluator after they commit. */
  @Post('evaluate')
  evaluate(@OrgId() orgId: string) {
    return this.alerts.evaluate(orgId);
  }
}
