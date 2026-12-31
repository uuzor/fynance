import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import type { AuthService } from '../auth/auth.service.js';
import type { ConvexService } from '../db/convex.service.js';
import { AdminLeadsService } from './admin-leads.service.js';
import { BillingService } from './billing.service.js';
import { ClosePeriodsService } from './close-periods.service.js';
import { TeamService } from './team.service.js';

function fakeConvex() {
  return {
    query: vi.fn(),
    mutation: vi.fn(),
  };
}

describe('BillingService', () => {
  it('rejects a non-positive usage quantity', () => {
    const convex = fakeConvex();
    const service = new BillingService(convex as unknown as ConvexService);
    expect(() =>
      service.recordUsage('org-1', { feature: 'workers', quantity: 0, unit: 'workers', source: 'test' }),
    ).toThrow(BadRequestException);
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it('records trimmed usage through Convex', async () => {
    const convex = fakeConvex();
    convex.mutation.mockResolvedValue({ id: 'usage-1' });
    const service = new BillingService(convex as unknown as ConvexService);
    await service.recordUsage('org-1', {
      feature: ' monthly_cost_records ',
      quantity: 2,
      unit: ' records ',
      source: ' test ',
    });
    expect(convex.mutation).toHaveBeenCalledWith('billing:recordUsage', {
      orgId: 'org-1',
      feature: 'monthly_cost_records',
      quantity: 2,
      unit: 'records',
      source: 'test',
      metadata: null,
    });
  });
});

describe('ClosePeriodsService', () => {
  it('rejects an invalid day key', () => {
    const service = new ClosePeriodsService(fakeConvex() as unknown as ConvexService);
    expect(() => service.get('org-1', 'day', '2026-12-1')).toThrow(BadRequestException);
  });

  it('passes a valid close payload to Convex', async () => {
    const convex = fakeConvex();
    convex.mutation.mockResolvedValue({ id: 'close-1' });
    const service = new ClosePeriodsService(convex as unknown as ConvexService);
    await service.close('org-1', 'user-1', {
      periodType: 'day',
      periodKey: '2026-12-26',
      totals: { openCount: 0 },
      jobIds: ['job-1'],
      batchId: 'B-1',
      changeOrderIds: ['co-1'],
    });
    expect(convex.mutation).toHaveBeenCalledWith('closePeriods:close', {
      orgId: 'org-1',
      periodType: 'day',
      periodKey: '2026-12-26',
      totals: { openCount: 0 },
      jobIds: ['job-1'],
      batchId: 'B-1',
      changeOrderIds: ['co-1'],
      notes: null,
      actorId: 'user-1',
    });
  });
});

describe('TeamService', () => {
  it('normalises an invite and returns a single-use accept URL', async () => {
    const convex = fakeConvex();
    convex.mutation.mockResolvedValue({ id: 'invite-1' });
    const service = new TeamService(
      convex as unknown as ConvexService,
      {} as AuthService,
    );
    const result = await service.create('org-1', 'user-1', {
      email: '  BOOKKEEPER@Example.com ',
      role: 'bookkeeper',
    });
    expect(result.acceptUrl).toContain('/accept-invite?token=');
    expect(convex.mutation).toHaveBeenCalledWith(
      'team:createInvite',
      expect.objectContaining({
        orgId: 'org-1',
        email: 'bookkeeper@example.com',
        role: 'bookkeeper',
        tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        invitedBy: 'user-1',
      }),
    );
  });

  it('rejects a role outside the membership roles', async () => {
    const service = new TeamService(
      fakeConvex() as unknown as ConvexService,
      {} as AuthService,
    );
    await expect(
      service.create('org-1', 'user-1', { email: 'a@b.co', role: 'technician' }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('AdminLeadsService', () => {
  it('rejects an unsupported lead status', () => {
    const service = new AdminLeadsService(fakeConvex() as unknown as ConvexService);
    expect(() =>
      service.update('4f32a978-2f30-4f6d-91a2-4c9f2674ca2e', { status: 'pending' }),
    ).toThrow(BadRequestException);
  });

  it('rejects a lead id that is not a UUID', () => {
    const service = new AdminLeadsService(fakeConvex() as unknown as ConvexService);
    expect(() => service.get('lead-1')).toThrow(BadRequestException);
  });
});
