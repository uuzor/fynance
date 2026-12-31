import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new BadRequestException(`${field} is required`);
  const trimmed = value.trim();
  if (!trimmed) throw new BadRequestException(`${field} is required`);
  if (trimmed.length > max) throw new BadRequestException(`${field} must be ${max} characters or fewer`);
  return trimmed;
}

@Injectable()
export class PrivacyService {
  constructor(private readonly convex: ConvexService) {}

  consents(orgId: string, subjectType?: string, subjectId?: string) {
    return this.convex.query('privacy:listConsents', {
      orgId,
      subjectType: subjectType ?? null,
      subjectId: subjectId ?? null,
    });
  }

  recordConsent(
    orgId: string,
    body: { subjectType?: unknown; subjectId?: unknown; kind?: unknown; granted?: unknown; source?: unknown } | undefined,
  ) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    if (typeof body.granted !== 'boolean') throw new BadRequestException('granted must be true or false');
    return this.convex.mutation('privacy:recordConsent', {
      orgId,
      subjectType: text(body.subjectType, 'subjectType', 40),
      subjectId: text(body.subjectId, 'subjectId', 120),
      kind: text(body.kind, 'kind', 60),
      granted: body.granted,
      source: typeof body.source === 'string' ? body.source.trim().slice(0, 120) : null,
    });
  }

  requests(orgId: string, status?: string) {
    return this.convex.query('privacy:listRequests', {
      orgId,
      status: status ?? null,
    });
  }

  createRequest(
    orgId: string,
    body:
      | {
          subjectType?: unknown;
          subjectId?: unknown;
          email?: unknown;
          type?: unknown;
          notes?: unknown;
          dueAt?: unknown;
        }
      | undefined,
  ) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    return this.convex.mutation('privacy:createRequest', {
      orgId,
      subjectType: text(body.subjectType, 'subjectType', 40),
      subjectId: typeof body.subjectId === 'string' ? body.subjectId.trim().slice(0, 120) : null,
      email: typeof body.email === 'string' ? body.email.trim().slice(0, 254) : null,
      type: text(body.type, 'type', 20),
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : null,
      dueAt: typeof body.dueAt === 'string' ? body.dueAt : null,
    });
  }

  updateRequest(
    orgId: string,
    id: string,
    body: { status?: unknown; notes?: unknown } | undefined,
  ) {
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    return this.convex.mutation('privacy:updateRequest', {
      orgId,
      requestId: id,
      status: text(body.status, 'status', 20),
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : null,
    });
  }
}
