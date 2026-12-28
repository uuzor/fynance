import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import {
  JobsService,
  normaliseCreateJob,
  normaliseJobLabelPatch,
  type JobLabels,
} from './jobs.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';
const JOB = 'f1a2b3c4-0000-4000-8000-000000000501';

const currentRow = {
  id: JOB,
  job_number: '1042',
  title: 'Johnson install',
  display_name: 'Johnson backyard install',
  reference: '1042',
  label: 'Johnson backyard install',
};

const current: JobLabels = {
  id: JOB,
  jobNumber: '1042',
  title: 'Johnson install',
  displayName: 'Johnson backyard install',
  reference: '1042',
  label: 'Johnson backyard install',
};

type Call = { path: string; args: Record<string, unknown> };

function fakeConvex(options: { missing?: boolean } = {}) {
  const calls: Call[] = [];
  const query = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'jobs:list') return { items: [], limit: args.limit, offset: args.offset };
    if (path === 'jobs:getLabels') {
      if (options.missing) throw new NotFoundException('job not found');
      return currentRow;
    }
    if (path === 'jobs:listOwnerFlags') {
      return [
        {
          id: 'flag-1',
          jobId: JOB,
          text: 'Drainage extra requested on site',
          at: '2026-12-26T12:00:00.000Z',
          author: 'Gabe Mercer',
        },
      ];
    }
    if (path === 'jobs:detail') {
      return {
        job: { id: args.jobId, label: 'Johnson install' },
        costLines: [],
        timeEntries: [],
        allocations: [],
        visits: [],
        estimateLines: [],
        crewOnSite: [],
        schedule: { visitCount: 0, visitsNote: 'No visits scheduled', schedulePct: 0 },
      };
    }
    throw new Error(`unexpected query: ${path}`);
  };
  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'jobs:createManual') return JOB;
    if (path === 'jobs:updateLabels') {
      return {
        ...currentRow,
        display_name: args.displayName,
        reference: args.reference,
        label: args.displayName ?? current.title ?? currentRow.job_number,
      };
    }
    if (path === 'jobs:addOwnerFlag') {
      return {
        id: 'flag-1',
        jobId: args.jobId,
        text: args.text,
        at: '2026-12-26T12:00:00.000Z',
        author: 'Gabe Mercer',
      };
    }
    throw new Error(`unexpected mutation: ${path}`);
  };
  return { convex: { query, mutation } as unknown as ConvexService, calls };
}

describe('normaliseJobLabelPatch', () => {
  it('rejects unknown fields', () => {
    expect(() => normaliseJobLabelPatch({ jobNumber: '9' }, current)).toThrow(BadRequestException);
  });

  it('requires displayName or reference', () => {
    expect(() => normaliseJobLabelPatch({}, current)).toThrow('body needs displayName or reference');
  });

  it('trims text and turns a blank display name into a title fallback', () => {
    const { labels, changed } = normaliseJobLabelPatch(
      { displayName: '  ', reference: '  JOB-1042  ' },
      current,
    );
    expect(labels.displayName).toBeNull();
    expect(labels.reference).toBe('JOB-1042');
    expect(labels.label).toBe('Johnson install');
    expect(changed).toEqual({ displayName: null, reference: 'JOB-1042' });
  });

  it('rejects text beyond the column limits', () => {
    expect(() => normaliseJobLabelPatch({ displayName: 'x'.repeat(121) }, current)).toThrow(
      'displayName: must be 120 characters or fewer',
    );
    expect(() => normaliseJobLabelPatch({ reference: 'x'.repeat(41) }, current)).toThrow(
      'reference: must be 40 characters or fewer',
    );
  });

  it('rejects control characters', () => {
    expect(() => normaliseJobLabelPatch({ displayName: 'Johnson\ninstall' }, current)).toThrow(
      'displayName: must not contain control characters',
    );
  });

  it('returns only the changed label fields', () => {
    const { labels, changed } = normaliseJobLabelPatch(
      { displayName: 'Johnson install', reference: '1042' },
      current,
    );
    expect(labels.label).toBe('Johnson install');
    expect(changed).toEqual({ displayName: 'Johnson install' });
  });
});

describe('normaliseCreateJob', () => {
  it('normalises a manual job and converts dollars-safe integers', () => {
    expect(
      normaliseCreateJob({
        name: '  Johnson install  ',
        customerName: ' Ann Johnson ',
        reference: ' JOB-1042 ',
        startAt: '2026-12-29T14:00:00.000Z',
        quotedTotalCents: 125000,
        materialBudgetCents: 100000,
        labourBudgetCents: null,
        address: { line1: '412 Maple St', city: 'Austin' },
      }),
    ).toEqual({
      name: 'Johnson install',
      customerName: 'Ann Johnson',
      reference: 'JOB-1042',
      status: 'scheduled',
      startAt: '2026-12-29T14:00:00.000Z',
      endAt: null,
      completedAt: null,
      quotedTotalCents: 125000,
      materialBudgetCents: 100000,
      labourBudgetCents: null,
      address: {
        line1: '412 Maple St',
        line2: null,
        city: 'Austin',
        region: null,
        postalCode: null,
        country: null,
      },
    });
  });

  it('rejects unknown fields, negative cents and bad statuses', () => {
    expect(() => normaliseCreateJob({ name: 'x', customerName: 'y', orgId: 'z' })).toThrow(
      'unknown field: orgId',
    );
    expect(() =>
      normaliseCreateJob({ name: 'x', customerName: 'y', quotedTotalCents: -1 }),
    ).toThrow('quotedTotalCents must not be negative');
    expect(() => normaliseCreateJob({ name: 'x', customerName: 'y', status: 'open' })).toThrow(
      'status is invalid',
    );
  });

  it('requires a job name and a customer', () => {
    expect(() => normaliseCreateJob({ customerName: 'Ann' })).toThrow('name is required');
    expect(() => normaliseCreateJob({ name: 'Install' })).toThrow('customerName is required');
  });
});

describe('JobsService', () => {
  it('creates a manual job through Convex and returns its detail', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    const result = await service.create(ORG, {
      name: 'Johnson install',
      customerName: 'Ann Johnson',
      quotedTotalCents: 125000,
    });

    expect(result).toMatchObject({ job: { id: JOB } });
    expect(calls[0]).toMatchObject({
      path: 'jobs:createManual',
      args: {
        orgId: ORG,
        name: 'Johnson install',
        customerName: 'Ann Johnson',
        quotedTotalCents: 125000,
        actorId: null,
      },
    });
    expect(calls[1]).toEqual({
      path: 'jobs:detail',
      args: { orgId: ORG, jobId: JOB },
    });
  });

  it('updates labels through Convex with only changed fields', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    const result = await service.updateLabels(ORG, JOB, {
      displayName: 'Johnson install',
      reference: 'JOB-1042',
    });

    expect(result).toMatchObject({
      displayName: 'Johnson install',
      reference: 'JOB-1042',
      label: 'Johnson install',
    });

    const update = calls.find((call) => call.path === 'jobs:updateLabels');
    expect(update?.args).toMatchObject({
      orgId: ORG,
      jobId: JOB,
      displayName: 'Johnson install',
      reference: 'JOB-1042',
      changed: {
        displayName: 'Johnson install',
        reference: 'JOB-1042',
      },
    });
  });

  it('does not write when the labels are unchanged', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    const result = await service.updateLabels(ORG, JOB, { displayName: 'Johnson backyard install' });

    expect(result.displayName).toBe('Johnson backyard install');
    expect(calls).toEqual([{ path: 'jobs:getLabels', args: { orgId: ORG, jobId: JOB } }]);
  });

  it('throws when the job is not in the org', async () => {
    const { convex } = fakeConvex({ missing: true });
    const service = new JobsService(convex);

    await expect(service.updateLabels(ORG, JOB, { displayName: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('trims the search term and clamps paging', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    await service.list(ORG, { q: '  johnson  ', limit: 999, offset: -4 });

    expect(calls[0]).toEqual({
      path: 'jobs:list',
      args: { orgId: ORG, status: null, review: null, q: 'johnson', limit: 200, offset: 0 },
    });
  });
});

describe('JobsService owner flags', () => {
  it('lists open flags newest first', async () => {
    const { convex } = fakeConvex();
    const service = new JobsService(convex);

    await expect(service.listOwnerFlags(ORG)).resolves.toEqual([
      {
        id: 'flag-1',
        jobId: JOB,
        text: 'Drainage extra requested on site',
        at: '2026-12-26T12:00:00.000Z',
        author: 'Gabe Mercer',
      },
    ]);
  });

  it('trims a flag and sends the actor to Convex', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    const result = await service.addOwnerFlag(ORG, JOB, { text: '  Extra steps  ' });

    expect(result.text).toBe('Extra steps');
    expect(calls[0]).toEqual({
      path: 'jobs:addOwnerFlag',
      args: { orgId: ORG, jobId: JOB, text: 'Extra steps', actorId: null },
    });
  });

  it('rejects an empty flag before calling Convex', async () => {
    const { convex, calls } = fakeConvex();
    const service = new JobsService(convex);

    await expect(service.addOwnerFlag(ORG, JOB, { text: '   ' })).rejects.toThrow(
      'text: is required',
    );
    expect(calls).toHaveLength(0);
  });
});
