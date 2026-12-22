import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { DbService } from '../db/db.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OrgRequest extends Request {
  orgId?: string;
}

export const OrgId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const request = ctx.switchToHttp().getRequest<OrgRequest>();
  if (!request.orgId) throw new UnauthorizedException('missing org context');
  return request.orgId;
});

/**
 * Temporary tenant resolution: `X-Org-Id` names the org. This stands in for
 * the session guard until auth exists, and it is why every route behind it is
 * still scoped by row level security rather than by trust.
 */
@Injectable()
export class OrgGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<OrgRequest>();
    const header = request.headers['x-org-id'];
    const orgId = Array.isArray(header) ? header[0] : header;
    if (!orgId || !UUID.test(orgId)) {
      throw new UnauthorizedException('X-Org-Id header is required');
    }

    const visible = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query('select 1 from org where id = $1', [orgId]);
      return (result.rowCount ?? 0) > 0;
    });
    if (!visible) throw new UnauthorizedException('unknown org');

    request.orgId = orgId;
    return true;
  }
}
