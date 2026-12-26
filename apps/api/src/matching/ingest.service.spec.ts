import type { DbService } from '../db/db.service.js';
import type { DuplicatesService } from './duplicates.service.js';
import { CostIngestService } from './ingest.service.js';
import type { MatchingService } from './matching.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const COST = '22222222-2222-2222-2222-222222222222';

function fakeDb(state: {
  status?: string;
  allocated?: number;
  superseded?: string | null;
}) {
  const client = {
    query: vi.fn(async () => ({
      rows: [
        {
          status: state.status ?? 'unmatched',
          allocated_cents: state.allocated ?? 0,
          superseded_by_id: state.superseded ?? null,
        },
      ],
      rowCount: 1,
    })),
  };
  const db = {
    withOrg: vi.fn(async (_org: string, fn: (c: unknown) => Promise<unknown>) =>
      fn(client),
    ),
  };
  return db;
}

function fakeServices() {
  const duplicates = { detect: vi.fn(async () => ({ linked: false })) };
  const matching = { propose: vi.fn(async () => []) };
  return {
    duplicates: duplicates as unknown as DuplicatesService,
    matching: matching as unknown as MatchingService,
    duplicatesMock: duplicates,
    matchingMock: matching,
  };
}

describe('CostIngestService', () => {
  it('detects duplicates before scoring an open record', async () => {
    const services = fakeServices();
    const service = new CostIngestService(
      fakeDb({}) as unknown as DbService,
      services.duplicates,
      services.matching,
    );

    const result = await service.process(ORG, COST, 'worker-1');

    expect(services.duplicatesMock.detect).toHaveBeenCalledWith(ORG, COST);
    expect(services.matchingMock.propose).toHaveBeenCalledWith(
      ORG,
      COST,
      'worker-1',
    );
    expect(result.skipped).toBe(false);
  });

  it('skips a superseded or already allocated record', async () => {
    const services = fakeServices();
    const service = new CostIngestService(
      fakeDb({ superseded: COST }) as unknown as DbService,
      services.duplicates,
      services.matching,
    );

    const result = await service.process(ORG, COST);

    expect(result.skipped).toBe(true);
    expect(services.duplicatesMock.detect).not.toHaveBeenCalled();
    expect(services.matchingMock.propose).not.toHaveBeenCalled();
  });

  it('does not score a record that auto-duplicate superseded', async () => {
    const services = fakeServices();
    services.duplicatesMock.detect.mockResolvedValue({
      linked: true,
      state: 'confirmed',
      primaryCostRecordId: COST,
      duplicateCostRecordId: 'other',
    });
    const service = new CostIngestService(
      fakeDb({}) as unknown as DbService,
      services.duplicates,
      services.matching,
    );

    const result = await service.process(ORG, COST);

    expect(result.skipped).toBe(true);
    expect(services.matchingMock.propose).not.toHaveBeenCalled();
  });
});
