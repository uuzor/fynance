import { Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

export interface DuplicateResult {
  linked: boolean;
  primaryCostRecordId?: string;
  duplicateCostRecordId?: string;
  state?: 'proposed' | 'confirmed';
}

@Injectable()
export class DuplicatesService {
  constructor(private readonly convex: ConvexService) {}

  async detect(
    orgId: string,
    costRecordId: string,
    windowDays?: number,
  ): Promise<DuplicateResult> {
    return await this.convex.mutation<DuplicateResult>('matching:detectDuplicate', {
      orgId,
      costRecordId,
      windowDays: windowDays ?? null,
    });
  }
}
