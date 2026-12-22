import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { optionalEnv } from '../../config/env.js';
import { ConnectionsService } from '../../connections/connections.service.js';
import { OrgGuard, OrgId } from '../../tenancy/org-context.js';
import { JobberClient } from './jobber.client.js';

@Controller()
export class JobberController {
  private readonly logger = new Logger(JobberController.name);

  constructor(
    private readonly connections: ConnectionsService,
    private readonly jobber: JobberClient,
  ) {}

  @Post('connections/jobber/authorize')
  @UseGuards(OrgGuard)
  authorize(@OrgId() orgId: string) {
    return this.connections.createAuthorization(orgId);
  }

  @Get('connections')
  @UseGuards(OrgGuard)
  list(@OrgId() orgId: string) {
    return this.connections.list(orgId);
  }

  @Delete('connections/:id')
  @UseGuards(OrgGuard)
  @HttpCode(204)
  async revoke(@OrgId() orgId: string, @Param('id') connectionId: string) {
    await this.connections.revoke(orgId, connectionId);
  }

  @Post('connections/:id/probe')
  @UseGuards(OrgGuard)
  probe(@OrgId() orgId: string, @Param('id') connectionId: string) {
    return this.jobber.probe(orgId, connectionId);
  }

  /** Public: Jobber redirects the browser here. Identity comes from `state`. */
  @Get('oauth/jobber/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() response: Response,
  ) {
    const target = optionalEnv('WEB_APP_URL') ?? 'http://localhost:3000';
    if (error || !code || !state) {
      response.redirect(`${target}/settings/connections?status=denied`);
      return;
    }

    try {
      const result = await this.connections.completeAuthorization(code, state, (token) =>
        this.jobber.fetchAccount(token),
      );
      response.redirect(
        `${target}/settings/connections?status=connected&connectionId=${result.connectionId}`,
      );
    } catch (failure) {
      this.logger.error(`jobber oauth failed: ${(failure as Error).message}`);
      response.redirect(`${target}/settings/connections?status=error`);
    }
  }
}
