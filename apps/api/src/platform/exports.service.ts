import { Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

@Injectable()
export class ExportsService {
  constructor(private readonly convex: ConvexService) {}

  async list(orgId: string, status?: string) {
    const items = await this.convex.query<Record<string, unknown>[]>('exports:list', {
      orgId,
      status: status ?? null,
      limit: 100,
    });
    return { items };
  }
}
