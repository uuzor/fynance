import {
  Body,
  Controller,
  Get,
  Logger,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { optionalEnv } from '../../config/env.js';
import { ConnectionsService } from '../../connections/connections.service.js';
import { OrgGuard, OrgId, Roles } from '../../tenancy/org-context.js';

function withStatus(path: string, status: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}status=${encodeURIComponent(status)}`;
}

@Controller()
export class QuickBooksOAuthController {
  private readonly logger = new Logger(QuickBooksOAuthController.name);

  constructor(private readonly connections: ConnectionsService) {}

  @Post('connections/quickbooks/authorize')
  @UseGuards(OrgGuard)
  @Roles('owner', 'office')
  authorize(@OrgId() orgId: string, @Body() body: { returnTo?: unknown } | undefined) {
    return this.connections.createQuickBooksAuthorization(orgId, body?.returnTo);
  }

  /** Public: Intuit redirects the browser here. Identity comes from `state`. */
  @Get('oauth/quickbooks/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('realmId') realmId: string | undefined,
    @Query('error') error: string | undefined,
    @Res() response: Response,
  ) {
    const target = optionalEnv('WEB_APP_URL') ?? 'http://localhost:3000';
    const returnTo = await this.connections.returnToForState(state);
    if (error || !code || !state || !realmId) {
      response.redirect(`${target}${withStatus(returnTo, 'denied')}`);
      return;
    }

    try {
      const result = await this.connections.completeQuickBooksAuthorization(
        code,
        state,
        realmId,
      );
      response.redirect(`${target}${withStatus(result.returnTo, 'connected')}`);
    } catch (failure) {
      this.logger.error(`quickbooks oauth failed: ${(failure as Error).message}`);
      response.redirect(`${target}${withStatus(returnTo, 'error')}`);
    }
  }
}
