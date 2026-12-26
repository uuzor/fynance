import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import {
  JobsService,
  normaliseJobLabelPatch,
  type JobLabels,
} from './jobs.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';
const JOB = 'f1a2b3c4-0000-4000-8000-000000000501';
const ACTOR = 'f1a2b3c4-0000-4000-8000-000000000101';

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

type QueryCall = { sql: string; params: unknown[] };

function fakeDb(handler: (sql: string, params: unknown[]) => unknown): DbService {
  const client = {
    query: async (sql: string, params: unknown[] = []) => handler(sql, params),
  } as unknown as PoolClient;
  return {
    withOrg: async <T>(_org: string, fn: (c: PoolClient) => Promise<T>): Promise<T> => fn(client),
  } as unknown as DbService;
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

describe('JobsService', () => {
  it('updates labels and audits only changed fields', async () => {
    const calls: QueryCall[] = [];
    const db = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('from job j')) return { rows: [currentRow], rowCount: 1 };
      if (sql.includes('from membership')) return { rows: [{ user_id: ACTOR }], rowCount: 1 };
      if (sql.includes('update job j')) {
        return {
          rows: [{ ...currentRow, display_name: 'Johnson install', reference: 'JOB-1042', label: 'Johnson install' }],
          rowCount: 1,
        };
      }
      if (sql.includes('insert into audit_log')) return { rows: [], rowCount: 1 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new JobsService(db);

    const result = await service.updateLabels(ORG, JOB, {
      displayName: 'Johnson install',
      reference: 'JOB-1042',
    });

    expect(result).toMatchObject({
      displayName: 'Johnson install',
      reference: 'JOB-1042',
      label: 'Johnson install',
    });

    const update = calls.find((call) => call.sql.includes('update job j'));
    expect(update?.params).toEqual([JOB, 'Johnson install', 'JOB-1042']);

    const audit = calls.find((call) => call.sql.includes('insert into audit_log'));
    expect(audit).toBeDefined();
    expect(audit?.params[0]).toBe(ORG);
    expect(audit?.params[1]).toBe(ACTOR);
    expect(audit?.params[2]).toBe(JOB);
    expect(JSON.parse(String(audit?.params[3]))).toEqual({
      displayName: 'Johnson backyard install',
      reference: '1042',
    });
    expect(JSON.parse(String(audit?.params[4]))).toEqual({
      displayName: 'Johnson install',
      reference: 'JOB-1042',
    });
  });

  it('does not write or audit when the labels are unchanged', async () => {
    const calls: QueryCall[] = [];
    const db = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('from job j')) return { rows: [currentRow], rowCount: 1 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new JobsService(db);

    const result = await service.updateLabels(ORG, JOB, { displayName: 'Johnson backyard install' });

    expect(result.displayName).toBe('Johnson backyard install');
    expect(calls).toHaveLength(1);
  });

  it('throws when the job is not in the org', async () => {
    const db = fakeDb(() => ({ rows: [], rowCount: 0 }));
    const service = new JobsService(db);

    await expect(service.updateLabels(ORG, JOB, { displayName: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('trims the search term and clamps paging', async () => {
    let captured: unknown[] = [];
    const db = fakeDb((sql, params) => {
      captured = params;
      if (sql.includes('from job j')) return { rows: [], rowCount: 0 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new JobsService(db);

    await service.list(ORG, { q: '  johnson  ', limit: 999, offset: -4 });

    expect(captured).toEqual([null, null, 'johnson', 200, 0]);
  });
});

describe('JobsService owner flags', () => {
  it('lists open flags newest first', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('from owner_flag')) {
        return {
          rows: [
            {
              id: 'flag-1',
              job_id: JOB,
              body: 'Drainage extra requested on site',
              created_at: '2026-12-26T12:00:00.000Z',
              author: 'Gabe Mercer',
            },
          ],
          rowCount: 1,
        };
      }
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new JobsService(db);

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

  it('trims a flag and audits the insert', async () => {
    const calls: QueryCall[] = [];
    const db = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('from job where id')) return { rows: [{ id: JOB }], rowCount: 1 };
      if (sql.includes('from membership')) return { rows: [{ user_id: ACTOR }], rowCount: 1 };
      if (sql.includes('insert into owner_flag')) {
        return {
          rows: [
            {
              id: 'flag-1',
              job_id: JOB,
              body: params[2],
              created_at: '2026-12-26T12:00:00.000Z',
              author: 'Gabe Mercer',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('insert into audit_log')) return { rows: [], rowCount: 1 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new JobsService(db);

    const result = await service.addOwnerFlag(ORG, JOB, { text: '  Extra steps  ' });

    expect(result.text).toBe('Extra steps');
    const insert = calls.find((call) => call.sql.includes('insert into owner_flag'));
    expect(insert?.params).toEqual([ORG, JOB, 'Extra steps', ACTOR]);
    const audit = calls.find((call) => call.sql.includes('insert into audit_log'));
    expect(JSON.parse(String(audit?.params[3]))).toEqual({
      flagId: 'flag-1',
      text: 'Extra steps',
    });
  });

  it('rejects an empty flag', async () => {
    const db = fakeDb(() => {
      throw new Error('no query expected');
    });
    const service = new JobsService(db);

    await expect(service.addOwnerFlag(ORG, JOB, { text: '   ' })).rejects.toThrow(
      'text: is required',
    );
  });
});
