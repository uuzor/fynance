import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { requireEnv } from '../config/env.js';
import { DbService } from '../db/db.service.js';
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
    private readonly db: DbService,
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

    const key = dedupeKey(event);
    const inserted = await this.db.withOrg(connection.orgId, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into webhook_event
           (org_id, connection_id, provider, topic, external_item_id, occurred_at, dedupe_key,
            signature_valid, payload, status)
         values ($1, $2, 'jobber', $3, $4, $5, $6, true, $7, 'queued')
         on conflict (provider, dedupe_key) do nothing
         returning id`,
        [
          connection.orgId,
          connection.connectionId,
          event.topic,
          event.itemId,
          event.occurredAt,
          key,
          JSON.stringify(event),
        ],
      );
      return result.rows[0]?.id ?? null;
    });

    if (!inserted) return { status: 'duplicate' };

    void this.process(connection.orgId, connection.connectionId, inserted, event.topic);
    return { status: 'queued', eventId: inserted };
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
        await this.db.withOrg(orgId, async (client) => {
          await client.query(
            `update connection set status = 'revoked', updated_at = now() where id = $1`,
            [connectionId],
          );
          await client.query('delete from connection_credential where connection_id = $1', [
            connectionId,
          ]);
        });
      } else if (resource !== 'ignored') {
        await this.sync.sync(orgId, connectionId, resource, 'webhook');
      }

      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update webhook_event set status = 'processed', processed_at = now() where id = $1`,
          [eventId],
        );
      });
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(`webhook ${eventId} (${topic}) failed: ${message}`);
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update webhook_event
              set status = 'failed', attempts = attempts + 1, last_error = $2
            where id = $1`,
          [eventId, message],
        );
      });
    }
  }

  private async resolveConnection(
    accountId: string | null,
  ): Promise<{ orgId: string; connectionId: string } | null> {
    if (!accountId) return null;
    return this.db.withWebhookIntake(async (client) => {
      const result = await client.query<{ id: string; org_id: string }>(
        `select id, org_id
           from connection
          where provider = 'jobber' and external_account_id = $1 and status = 'active'
          limit 1`,
        [accountId],
      );
      const row = result.rows[0];
      return row ? { orgId: row.org_id, connectionId: row.id } : null;
    });
  }
}
