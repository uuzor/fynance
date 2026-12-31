import { BadRequestException } from '@nestjs/common';
import type { ConvexService } from '../db/convex.service.js';
import { CostsService } from './costs.service.js';

function service() {
  const convex = { query: vi.fn(), mutation: vi.fn() };
  return { costs: new CostsService(convex as unknown as ConvexService), convex };
}

const recordId = '11111111-1111-1111-1111-111111111111';
const jobId = '22222222-2222-2222-2222-222222222222';

describe('CostsService.allocate validation', () => {
  it('rejects an empty allocation list before touching Convex', async () => {
    const { costs, convex } = service();
    await expect(costs.allocate(recordId, recordId, [])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it('rejects malformed job ids and amounts', async () => {
    const { costs, convex } = service();
    await expect(
      costs.allocate(recordId, recordId, [{ jobId: '1042', amountCents: 100 }]),
    ).rejects.toThrow('valid jobId');
    await expect(
      costs.allocate(recordId, recordId, [{ jobId, amountCents: 10.5 }]),
    ).rejects.toThrow('positive integer');
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it('rejects the same job twice', async () => {
    const { costs, convex } = service();
    await expect(
      costs.allocate(recordId, recordId, [
        { jobId, amountCents: 100 },
        { jobId, amountCents: 200 },
      ]),
    ).rejects.toThrow('each job may appear once');
    expect(convex.mutation).not.toHaveBeenCalled();
  });
});
