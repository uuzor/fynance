import { describe, expect, it } from 'vitest';
import {
  clientDisplayName,
  mapEstimateLineType,
  mapExpense,
  mapJob,
  mapJobStatus,
  mapTimesheet,
  propertyFields,
  toCents,
  toDate,
} from './jobber.mapper.js';

describe('mapJobStatus', () => {
  it('maps provider statuses onto the canonical set', () => {
    expect(mapJobStatus('UNSCHEDULED')).toBe('unscheduled');
    expect(mapJobStatus('scheduled')).toBe('scheduled');
    expect(mapJobStatus('IN_PROGRESS')).toBe('in_progress');
    expect(mapJobStatus('REQUIRES_INVOICING')).toBe('in_progress');
    expect(mapJobStatus('COMPLETED')).toBe('completed');
    expect(mapJobStatus('CANCELED')).toBe('cancelled');
    expect(mapJobStatus('ARCHIVED')).toBe('archived');
  });

  it('falls back to scheduled for unknown or missing values', () => {
    expect(mapJobStatus('SOMETHING_NEW')).toBe('scheduled');
    expect(mapJobStatus(null)).toBe('scheduled');
  });
});

describe('toCents', () => {
  it('converts floats and strings without drifting', () => {
    expect(toCents(480)).toBe(48000);
    expect(toCents(480.005)).toBe(48001);
    expect(toCents('19.99')).toBe(1999);
    expect(toCents(0.1 + 0.2)).toBe(30);
  });

  it('treats missing or unparseable values as zero', () => {
    expect(toCents(null)).toBe(0);
    expect(toCents(undefined)).toBe(0);
    expect(toCents('abc')).toBe(0);
  });
});

describe('toDate', () => {
  it('keeps the calendar date in UTC', () => {
    expect(toDate('2026-07-16T16:31:31-06:00')).toBe('2026-07-16');
    expect(toDate('nonsense')).toBeNull();
    expect(toDate(null)).toBeNull();
  });
});

describe('clientDisplayName', () => {
  it('prefers company with person, then company, then person, then id', () => {
    expect(
      clientDisplayName({ id: '1', companyName: 'Maple St LLC', firstName: 'Ann', lastName: 'Lee' }),
    ).toBe('Maple St LLC (Ann Lee)');
    expect(clientDisplayName({ id: '1', companyName: 'Maple St LLC' })).toBe('Maple St LLC');
    expect(clientDisplayName({ id: '1', firstName: 'Ann', lastName: 'Lee' })).toBe('Ann Lee');
    expect(clientDisplayName({ id: 'Z2lk' })).toBe('Client Z2lk');
    expect(clientDisplayName(null)).toBe('Unknown client');
  });
});

describe('propertyFields', () => {
  it('flattens the address and truncates the country', () => {
    expect(
      propertyFields({
        id: 'p1',
        address: {
          street1: '12 Maple St',
          city: 'Austin',
          province: 'TX',
          postalCode: '78701',
          country: 'USA',
        },
      }),
    ).toEqual({
      externalId: 'p1',
      line1: '12 Maple St',
      line2: null,
      city: 'Austin',
      region: 'TX',
      postalCode: '78701',
      country: 'US',
    });
  });

  it('survives a missing property', () => {
    expect(propertyFields(null).externalId).toBeNull();
  });
});

describe('mapJob', () => {
  it('maps a job with visits', () => {
    const mapped = mapJob({
      id: 'job-1',
      jobNumber: 1042,
      title: 'Johnson install',
      jobStatus: 'IN_PROGRESS',
      total: 1250.5,
      invoicedTotal: 500,
      startAt: '2026-07-16T08:00:00Z',
      updatedAt: '2026-07-16T18:00:00Z',
      client: { id: 'c1', companyName: 'Johnson' },
      property: { id: 'p1', address: { city: 'Austin' } },
      visits: {
        edges: [
          {
            node: {
              id: 'v1',
              startAt: '2026-07-16T08:00:00Z',
              assignedUsers: {
                edges: [{ node: { id: 'u1', name: { full: 'Ann Lee' } } }],
              },
            },
          },
        ],
      },
    });

    expect(mapped.status).toBe('in_progress');
    expect(mapped.rawStatus).toBe('IN_PROGRESS');
    expect(mapped.jobNumber).toBe('1042');
    expect(mapped.quotedTotalCents).toBe(125050);
    expect(mapped.invoicedTotalCents).toBe(50000);
    expect(mapped.client).toEqual({ externalId: 'c1', displayName: 'Johnson' });
    expect(mapped.visits).toEqual([
      {
        externalId: 'v1',
        startAt: '2026-07-16T08:00:00Z',
        endAt: null,
        status: null,
        assignedWorkers: [{ externalId: 'u1', displayName: 'Ann Lee' }],
      },
    ]);
    expect(mapped.estimateLines).toBeNull();
  });

  it('maps quote line items into material/labour estimate lines', () => {
    const mapped = mapJob({
      id: 'job-2',
      jobNumber: 2,
      title: 'Estimate job',
      jobStatus: 'SCHEDULED',
      total: 5000,
      lineItems: {
        nodes: [
          {
            id: 'li-mat',
            name: 'Pavers',
            description: 'Patio pavers',
            quantity: 10,
            unitCost: 50,
            totalCost: 500,
            category: 'Materials',
          },
          {
            id: 'li-lab',
            name: 'Crew labour',
            quantity: 8,
            unitCost: 75,
            totalCost: 600,
            category: 'Labour',
          },
          {
            id: 'li-other',
            name: 'Permit fee',
            quantity: 1,
            totalCost: 120,
          },
        ],
      },
    });

    expect(mapped.estimateLines).toEqual([
      {
        externalId: 'li-mat',
        lineType: 'material',
        description: 'Patio pavers',
        quantity: 10,
        unit: null,
        unitCostCents: 5000,
        unitPriceCents: null,
        totalCents: 50000,
        category: 'Materials',
        itemExternalId: null,
      },
      {
        externalId: 'li-lab',
        lineType: 'labour',
        description: 'Crew labour',
        quantity: 8,
        unit: null,
        unitCostCents: 7500,
        unitPriceCents: null,
        totalCents: 60000,
        category: 'Labour',
        itemExternalId: null,
      },
      {
        externalId: 'li-other',
        lineType: 'other',
        description: 'Permit fee',
        quantity: 1,
        unit: null,
        unitCostCents: null,
        unitPriceCents: null,
        totalCents: 12000,
        category: null,
        itemExternalId: null,
      },
    ]);
  });

  it('keeps an empty line-item snapshot as empty (not null)', () => {
    const mapped = mapJob({ id: 'job-3', lineItems: { nodes: [] } });
    expect(mapped.estimateLines).toEqual([]);
  });
});

describe('mapEstimateLineType', () => {
  it('classifies by category first, then name/product/description', () => {
    expect(mapEstimateLineType({ category: 'Labor', name: 'Stone' })).toBe('labour');
    expect(mapEstimateLineType({ category: 'Materials', name: 'Install' })).toBe('material');
    expect(mapEstimateLineType({ name: 'Crew hours' })).toBe('labour');
    expect(mapEstimateLineType({ name: 'Paver supply' })).toBe('material');
    expect(mapEstimateLineType({ description: 'Service visit' })).toBe('labour');
    expect(mapEstimateLineType({ name: 'Permit' })).toBe('other');
  });
});

describe('mapExpense', () => {
  it('keeps the amount, date and job link, and nothing else', () => {
    const mapped = mapExpense({
      id: 'e1',
      title: 'Supply run',
      description: 'fittings',
      date: '2026-07-16T12:00:00Z',
      total: 480,
      linkedJob: { id: 'job-1' },
    });
    expect(mapped).toMatchObject({
      externalId: 'e1',
      amountCents: 48000,
      incurredOn: '2026-07-16',
      description: 'Supply run — fittings',
      linkedJobExternalId: 'job-1',
    });
  });

  it('skips an expense with no usable date', () => {
    expect(mapExpense({ id: 'e2', total: 10, date: null })).toBeNull();
  });

  it('leaves the job link null when the expense is not linked', () => {
    const mapped = mapExpense({ id: 'e3', title: 'Fuel', date: '2026-07-16', total: 40 });
    expect(mapped?.linkedJobExternalId).toBeNull();
    expect(mapped?.description).toBe('Fuel');
  });
});

describe('mapTimesheet', () => {
  it('converts seconds to minutes and keeps the worker', () => {
    const mapped = mapTimesheet({
      id: 't1',
      startAt: '2026-07-16T08:00:00Z',
      endAt: '2026-07-16T12:30:00Z',
      finalDuration: 16200,
      labourRate: 45,
      job: { id: 'job-1' },
      user: { id: 'u1', name: { full: 'Dana Ruiz' } },
    });

    expect(mapped).toMatchObject({
      externalId: 't1',
      minutes: 270,
      workDate: '2026-07-16',
      billRateCents: 4500,
      jobExternalId: 'job-1',
      worker: { externalId: 'u1', displayName: 'Dana Ruiz' },
    });
  });

  it('names a worker without a name and tolerates a running timer', () => {
    const mapped = mapTimesheet({
      id: 't2',
      startAt: '2026-07-16T08:00:00Z',
      finalDuration: null,
      user: { id: 'abcdef123456' },
    });
    expect(mapped?.minutes).toBe(0);
    expect(mapped?.worker?.displayName).toBe('Crew 123456');
  });

  it('skips an entry with no start', () => {
    expect(mapTimesheet({ id: 't3', startAt: null })).toBeNull();
  });
});
