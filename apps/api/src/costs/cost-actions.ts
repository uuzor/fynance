import { BadRequestException } from '@nestjs/common';

export interface CostCorrectionCurrent {
  vendor: string | null;
  amountCents: number;
  allocatedCents: number;
  incurredOn: string;
}

export interface CostCorrection {
  vendor?: string;
  amountCents?: number;
  incurredOn?: string;
}

const EDITABLE = ['vendor', 'amountCents', 'incurredOn'] as const;
type Editable = (typeof EDITABLE)[number];

function asVendor(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('vendor: must be text');
  const text = value.trim();
  if (!text) throw new BadRequestException('vendor: is required');
  if (text.length > 200) throw new BadRequestException('vendor: must be 200 characters or fewer');
  return text;
}

function asCents(value: unknown): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed <= 0) {
    throw new BadRequestException('amountCents: must be a positive whole number of cents');
  }
  if (parsed > 1_000_000_000_000) {
    throw new BadRequestException('amountCents: is larger than this ledger allows');
  }
  return parsed;
}

function asDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('incurredOn: must be YYYY-MM-DD');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('incurredOn: is not a real date');
  }
  return value;
}

/**
 * Corrections change the extracted fields on an open capture. They never change
 * a superseded row, and they cannot cut the amount below money already placed.
 */
export function normaliseCostCorrection(
  body: unknown,
  current: CostCorrectionCurrent,
): { correction: CostCorrection; changed: CostCorrection } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('body must be an object');
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!EDITABLE.includes(key as Editable)) {
      throw new BadRequestException(`unknown field: ${key}`);
    }
  }
  if (Object.keys(input).length === 0) {
    throw new BadRequestException('body needs vendor, amountCents or incurredOn');
  }

  const correction: CostCorrection = {};
  if ('vendor' in input) correction.vendor = asVendor(input.vendor);
  if ('amountCents' in input) {
    correction.amountCents = asCents(input.amountCents);
    if (correction.amountCents < current.allocatedCents) {
      throw new BadRequestException(
        `amountCents: cannot be below ${current.allocatedCents} cents already allocated`,
      );
    }
  }
  if ('incurredOn' in input) correction.incurredOn = asDate(input.incurredOn);

  const changed: CostCorrection = {};
  if (correction.vendor !== undefined && correction.vendor !== (current.vendor ?? '')) {
    changed.vendor = correction.vendor;
  }
  if (correction.amountCents !== undefined && correction.amountCents !== current.amountCents) {
    changed.amountCents = correction.amountCents;
  }
  if (correction.incurredOn !== undefined && correction.incurredOn !== current.incurredOn) {
    changed.incurredOn = correction.incurredOn;
  }

  return { correction, changed };
}

export function normaliseActionReason(value: unknown, required: boolean): string | null {
  if (value === undefined || value === null) {
    if (required) throw new BadRequestException('reason: is required by this org');
    return null;
  }
  if (typeof value !== 'string') throw new BadRequestException('reason: must be text');
  const text = value.trim();
  if (!text) {
    if (required) throw new BadRequestException('reason: is required by this org');
    return null;
  }
  if (text.length > 500) throw new BadRequestException('reason: must be 500 characters or fewer');
  return text;
}
