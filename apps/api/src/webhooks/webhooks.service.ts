import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { requireEnv } from '../config/env.js';
import { ConvexService } from '../db/convex.service.js';
import { SyncService } from '../sync/sync.service.js';
import {
  dedupeKey,
  parseJobberWebhook,
  resourceForTopic,
  verifyJobberSignature,
} from './jobber-webhook.verifier.js';

export interface WebhookOutcome {
  status: 'processed' | 'queued' | 'duplicate' | 'ignored';
  eventId?: string;
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly sync: SyncService,
  ) {}

  /**
   * Verifies, stores, then processes out of band. Jobber expects a response in
   * under a second, so the row is the durable handoff: if the process dies
   * mid-sync the event stays `queued` and can be replayed.
   */
  async receiveJobber(rawBody: Buffer, signature: string | undefined): Promise<WebhookOutcome> {
    if (!verifyJobberSignature(rawBody, signature, requireEnv('JOBBER_CLIENT_SECRET'))) {
      throw new UnauthorizedException('invalid webhook signature');
    }

    const event = parseJobberWebhook(JSON.parse(rawBody.toString('utf8') || '{}'));
    if (!event) return { status: 'ignored' };

    const connection = await this.resolveConnection(event.accountId);
    if (!connection) {
      this.logger.warn(`no active jobber connection for account ${event.accountId ?? 'unknown'}`);
      return { status: 'ignored' };
    }

    const eventId = await this.convex.mutation<string | null>('webhooks:receive', {
      orgId: connection.orgId,
      connectionId: connection.connectionId,
      provider: 'jobber',
      topic: event.topic,
      externalItemId: event.itemId,
      occurredAt: event.occurredAt,
      dedupeKey: dedupeKey(event),
      payload: event,
    });
    if (!eventId) return { status: 'duplicate' };

    void this.process(connection.orgId, connection.connectionId, eventId, event.topic);
    return { status: 'queued', eventId };
  }

  private async process(
    orgId: string,
    connectionId: string,
    eventId: string,
    topic: string,
  ): Promise<void> {
    const resource = resourceForTopic(topic);
    try {
      if (resource === 'disconnect') {
        await this.convex.mutation('connections:setStatus', {
          orgId,
          connectionId,
          status: 'revoked',
          deleteCredential: true,
        });
      } else if (resource !== 'ignored') {
        await this.sync.sync(orgId, connectionId, resource, 'webhook');
      }

      await this.convex.mutation('webhooks:finish', {
        orgId,
        eventId,
        status: 'processed',
        error: null,
      });
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(`webhook ${eventId} (${topic}) failed: ${message}`);
      await this.convex
        .mutation('webhooks:finish', {
          orgId,
          eventId,
          status: 'failed',
          error: message,
        })
        .catch((finishError: unknown) => {
          this.logger.error(
            `could not record failed webhook ${eventId}: ${(finishError as Error).message}`,
          );
        });
    }
  }

  private async resolveConnection(
    accountId: string | null,
  ): Promise<{ orgId: string; connectionId: string } | null> {
    if (!accountId) return null;
    return await this.convex.query<{ orgId: string; connectionId: string } | null>(
      'webhooks:resolveConnection',
      { provider: 'jobber', externalAccountId: accountId },
    );
  }
}
