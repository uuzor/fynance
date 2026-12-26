import { BadRequestException } from '@nestjs/common';
import {
  normaliseActionReason,
  normaliseCostCorrection,
} from './cost-actions.js';
import { inQuietHours } from './cost-actions.service.js';

const current = {
  vendor: null,
  amountCents: 31800,
  allocatedCents: 0,
  incurredOn: '2026-12-26',
};

describe('normaliseCostCorrection', () => {
  it('rejects unknown fields and an empty patch', () => {
    expect(() =>
      normaliseCostCorrection({ description: 'x' }, current),
    ).toThrow(BadRequestException);
    expect(() => normaliseCostCorrection({}, current)).toThrow(
      'body needs vendor, amountCents or incurredOn',
    );
  });

  it('trims a vendor and returns only what changed', () => {
    const { changed } = normaliseCostCorrection(
      { vendor: '  Site One  ', amountCents: 31800 },
      current,
    );
    expect(changed).toEqual({ vendor: 'Site One' });
  });

  it('rejects an amount below money already allocated', () => {
    expect(() =>
      normaliseCostCorrection(
        { amountCents: 1000 },
        { ...current, allocatedCents: 2000 },
      ),
    ).toThrow('cannot be below 2000 cents already allocated');
  });

  it('rejects impossible calendar dates', () => {
    expect(() =>
      normaliseCostCorrection({ incurredOn: '2026-02-30' }, current),
    ).toThrow('is not a real date');
    expect(() =>
      normaliseCostCorrection({ incurredOn: '26 Dec' }, current),
    ).toThrow('must be YYYY-MM-DD');
  });

  it('accepts a real date and positive whole cents', () => {
    const { changed } = normaliseCostCorrection(
      { amountCents: 40000, incurredOn: '2026-12-24' },
      current,
    );
    expect(changed).toEqual({ amountCents: 40000, incurredOn: '2026-12-24' });
  });
});

describe('normaliseActionReason', () => {
  it('requires a reason when the org asks for one', () => {
    expect(() => normaliseActionReason(undefined, true)).toThrow(
      'reason: is required by this org',
    );
    expect(() => normaliseActionReason('   ', true)).toThrow(
      'reason: is required by this org',
    );
  });

  it('lets an optional reason be blank', () => {
    expect(normaliseActionReason(undefined, false)).toBeNull();
    expect(normaliseActionReason('  no job found  ', false)).toBe(
      'no job found',
    );
  });

  it('caps the reason length', () => {
    expect(() => normaliseActionReason('x'.repeat(501), false)).toThrow(
      'reason: must be 500 characters or fewer',
    );
  });
});

describe('inQuietHours', () => {
  it('handles a quiet window that crosses midnight', () => {
    expect(inQuietHours('22:30', '19:00', '07:00')).toBe(true);
    expect(inQuietHours('03:00', '19:00', '07:00')).toBe(true);
    expect(inQuietHours('07:00', '19:00', '07:00')).toBe(false);
    expect(inQuietHours('12:00', '19:00', '07:00')).toBe(false);
  });

  it('handles a same-day window', () => {
    expect(inQuietHours('13:00', '12:00', '14:00')).toBe(true);
    expect(inQuietHours('14:00', '12:00', '14:00')).toBe(false);
  });
});
