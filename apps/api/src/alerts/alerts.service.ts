import { Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import type { AlertType } from '../settings/settings.service.js';

export type AlertSeverity = 'low' | 'medium' | 'high';

export interface AlertDetail {
  summary: string;
  evidence: string[];
  action: string;
}

export interface AlertCandidate {
  type: AlertType;
  severity: AlertSeverity;
  dedupeKey: string;
  title: string;
  detail: AlertDetail;
  jobId?: string | null;
  costRecordId?: string | null;
  timeEntryId?: string | null;
}

export interface AlertRuleStats {
  active: number;
  created: number;
  updated: number;
  resolved: number;
  muted: boolean;
}

export interface AlertEvaluationResult {
  active: number;
  created: number;
  updated: number;
  resolved: number;
  byType: Record<AlertType, AlertRuleStats>;
}

@Injectable()
export class AlertsService {
  constructor(private readonly convex: ConvexService) {}

  async evaluate(orgId: string): Promise<AlertEvaluationResult> {
    return await this.convex.mutation<AlertEvaluationResult>('alerts:evaluate', {
      orgId,
    });
  }
}
