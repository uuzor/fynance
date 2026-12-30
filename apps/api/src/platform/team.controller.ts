import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SESSION_COOKIE } from '../auth/auth.service.js';
import { ActorId, OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { TeamService, type CreateInviteInput } from './team.service.js';

function secureCookies(): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

@Controller('team')
@UseGuards(OrgGuard)
@Roles('owner')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get('invites')
  list(@OrgId() orgId: string) {
    return this.team.list(orgId);
  }

  @Post('invites')
  create(
    @OrgId() orgId: string,
    @ActorId() actorId: string | null,
    @Body() body: CreateInviteInput | undefined,
  ) {
    return this.team.create(orgId, actorId, body);
  }

  @Delete('invites/:id')
  @HttpCode(200)
  revoke(
    @OrgId() orgId: string,
    @ActorId() actorId: string | null,
    @Param('id') id: string,
  ) {
    return this.team.revoke(orgId, id, actorId);
  }
}

@Controller('auth')
export class TeamInviteController {
  constructor(private readonly team: TeamService) {}

  @Post('accept-invite')
  @HttpCode(201)
  async accept(
    @Body() body: { token?: unknown; name?: unknown; password?: unknown } | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const created = await this.team.accept(body?.token, body, {
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip ?? null,
    });
    response.cookie(SESSION_COOKIE, created.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies(),
      path: '/',
      expires: new Date(created.session.expiresAt),
    });
    return created.session;
  }
}
