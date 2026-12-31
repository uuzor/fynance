import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { LeadsService } from './leads.service.js';

function fakeConvex() {
  const calls: Array<{ path: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: async () => null,
    mutation: async (path: string, args: Record<string, unknown>) => {
      calls.push({ path, args });
      return { id: 'lead-1', created: true, status: 'new' };
    },
  } as unknown as ConvexService;
  return { convex, calls };
}

describe('LeadsService', () => {
  it('normalizes a landing lead before writing it to Convex', async () => {
    const { convex, calls } = fakeConvex();
    const service = new LeadsService(convex);

    await expect(
      service.submit({
        name: '  Pat Reyes ',
        email: ' PAT@Example.com ',
        company: ' Reyes Landscaping ',
        phone: '(512) 555-0126',
        trade: 'Landscaping',
        message: ' Need help with job costs. ',
        source: 'landing_form',
        landingPath: '/',
        referrer: 'https://example.com/search',
        utmSource: 'google',
        consentMarketing: true,
      }),
    ).resolves.toEqual({ id: 'lead-1', created: true, status: 'new' });

    expect(calls).toEqual([
      {
        path: 'leads:submit',
        args: {
          name: 'Pat Reyes',
          email: 'PAT@Example.com',
          company: 'Reyes Landscaping',
          phoneE164: '+15125550126',
          trade: 'Landscaping',
          message: 'Need help with job costs.',
          source: 'landing_form',
          landingPath: '/',
          referrer: 'https://example.com/search',
          utmSource: 'google',
          utmMedium: undefined,
          utmCampaign: undefined,
          utmContent: undefined,
          utmTerm: undefined,
          consentMarketing: true,
        },
      },
    ]);
  });

  it('rejects an invalid email', async () => {
    const { convex } = fakeConvex();
    const service = new LeadsService(convex);
    await expect(
      service.submit({ name: 'Pat Reyes', email: 'not-an-email' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid phone number', async () => {
    const { convex } = fakeConvex();
    const service = new LeadsService(convex);
    await expect(
      service.submit({ name: 'Pat Reyes', email: 'pat@example.com', phone: '12' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
