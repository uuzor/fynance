import { BadRequestException, Injectable } from '@nestjs/common';
import { toE164 } from '../channels/phone.js';
import { ConvexService } from '../db/convex.service.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const LIMITS = {
  name: 120,
  email: 254,
  company: 160,
  phone: 40,
  trade: 80,
  message: 2_000,
  source: 80,
  landingPath: 500,
  referrer: 1_000,
  utmSource: 120,
  utmMedium: 120,
  utmCampaign: 120,
  utmContent: 120,
  utmTerm: 120,
} as const;

type LeadField = keyof typeof LIMITS;

function optionalText(
  value: unknown,
  field: LeadField,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > LIMITS[field]) {
    throw new BadRequestException(`${field} is too long`);
  }
  return trimmed;
}

export interface LeadSubmission {
  id: string;
  created: boolean;
  status: string;
}

@Injectable()
export class LeadsService {
  constructor(private readonly convex: ConvexService) {}

  async submit(body: Record<string, unknown>): Promise<LeadSubmission> {
    const name = optionalText(body.name, 'name');
    if (!name || name.length < 2) {
      throw new BadRequestException('name is required');
    }
    const email = optionalText(body.email, 'email');
    if (!email || !EMAIL.test(email)) {
      throw new BadRequestException('a valid email is required');
    }

    const phoneRaw = optionalText(body.phone, 'phone');
    const phoneE164 = phoneRaw ? toE164(phoneRaw) : null;
    if (phoneRaw && !phoneE164) {
      throw new BadRequestException('phone must be a valid number');
    }

    const landingPath = optionalText(body.landingPath, 'landingPath');
    if (landingPath && !landingPath.startsWith('/')) {
      throw new BadRequestException('landingPath must be an app-relative path');
    }

    return await this.convex.mutation<LeadSubmission>('leads:submit', {
      name,
      email,
      company: optionalText(body.company, 'company'),
      phoneE164,
      trade: optionalText(body.trade, 'trade'),
      message: optionalText(body.message, 'message'),
      source: optionalText(body.source, 'source') ?? 'landing_form',
      landingPath,
      referrer: optionalText(body.referrer, 'referrer'),
      utmSource: optionalText(body.utmSource, 'utmSource'),
      utmMedium: optionalText(body.utmMedium, 'utmMedium'),
      utmCampaign: optionalText(body.utmCampaign, 'utmCampaign'),
      utmContent: optionalText(body.utmContent, 'utmContent'),
      utmTerm: optionalText(body.utmTerm, 'utmTerm'),
      consentMarketing: body.consentMarketing === true,
    });
  }
}
