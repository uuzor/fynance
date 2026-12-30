import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['new', 'contacted', 'qualified', 'converted', 'lost', 'spam']);

@Injectable()
export class AdminLeadsService {
  constructor(private readonly convex: ConvexService) {}

  list(q?: string, status?: string, limit = 100) {
    return this.convex.query('leadAdmin:list', {
      q: q ?? null,
      status: status ?? null,
      limit,
    });
  }

  get(id: string) {
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    return this.convex.query('leadAdmin:get', { id });
  }

  update(
    id: string,
    body: { status?: unknown; adminNotes?: unknown; ownerUserId?: unknown } | undefined,
  ) {
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    if (body.status !== undefined && (typeof body.status !== 'string' || !STATUSES.has(body.status))) {
      throw new BadRequestException('status is not supported');
    }
    return this.convex.mutation('leadAdmin:update', {
      id,
      status: body.status ?? undefined,
      adminNotes: typeof body.adminNotes === 'string' ? body.adminNotes.slice(0, 4000) : body.adminNotes === null ? null : undefined,
      ownerUserId: typeof body.ownerUserId === 'string' ? body.ownerUserId : body.ownerUserId === null ? null : undefined,
      actorId: null,
    });
  }

  addNote(id: string, note: unknown) {
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    if (typeof note !== 'string' || !note.trim()) throw new BadRequestException('note is required');
    if (note.length > 4000) throw new BadRequestException('note must be 4000 characters or fewer');
    return this.convex.mutation('leadAdmin:addNote', { id, note, actorId: null });
  }
}
