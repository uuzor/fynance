import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

export interface ChangeOrderDraft {
  id: string;
  jobId: string;
  number: string | null;
  description: string | null;
  amountCents: number;
  status: string;
  createdAt: string;
  existing: boolean;
}

@Injectable()
export class ChangeOrdersService {
  constructor(private readonly convex: ConvexService) {}

  async createDraft(
    orgId: string,
    input: { jobId?: unknown; amountCents?: unknown; description?: unknown },
  ): Promise<ChangeOrderDraft> {
    const jobId = typeof input.jobId === 'string' ? input.jobId.trim() : '';
    const amountCents = Number(input.amountCents);
    if (!jobId) throw new BadRequestException('jobId is required');
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new BadRequestException('amountCents must be a positive integer');
    }
    const description =
      typeof input.description === 'string' && input.description.trim()
        ? input.description.trim()
        : null;
    return await this.convex.mutation<ChangeOrderDraft>(
      'changeOrders:createDraft',
      { orgId, jobId, amountCents, description },
    );
  }
}
