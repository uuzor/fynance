import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';

// Cents as bigint would otherwise arrive as strings. Every int8 in this schema
// is money or a minute count, well inside the safe integer range.
types.setTypeParser(20, (value) => Number(value));

/**
 * Postgres access with tenant scoping.
 *
 * Every tenant query must run inside `withOrg`, which sets `app.org_id` for the
 * transaction so row level security applies. Webhook intake runs before the org
 * is known, so it uses `query` and then continues inside `withOrg`.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  private readonly pool: Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
    });
    this.pool.on('error', (error) => this.logger.error(`idle client error: ${error.message}`));
  }

  query<T extends QueryResultRow>(sql: string, params: unknown[] = []) {
    return this.pool.query<T>(sql, params);
  }

  async withOrg<T>(orgId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query('select set_config($1, $2, true)', ['app.org_id', orgId]);
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Sender lookup before the tenant is known. Scoped to a single transaction
   * and gated by the `channel_sender_lookup` policy on `worker`.
   */
  async withChannelLookup<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.channel_lookup', 'on', true)");
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Session resolution before the active org is known. The opt-in flag allows
   * AuthService to read auth_session and the user's org memberships by token
   * hash; it then sets app.org_id before any tenant query.
   */
  async withSessionLookup<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.session_lookup', 'on', true)");
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Webhook intake before the tenant is known. Read-only on `connection`, so
   * the provider account id can be resolved to an org.
   */
  async withWebhookIntake<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.webhook_intake', 'on', true)");
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
