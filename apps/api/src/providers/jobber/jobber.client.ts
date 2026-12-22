import { Injectable, Logger } from '@nestjs/common';
import { optionalEnv } from '../../config/env.js';
import { ConnectionsService } from '../../connections/connections.service.js';
import { ACCOUNT_QUERY, PROBE_QUERY, PROBE_TYPES } from './jobber.queries.js';
import type {
  JobberGraphqlErrorShape,
  JobberGraphqlResponse,
} from './jobber.types.js';

const ENDPOINT = 'https://api.getjobber.com/api/graphql';
const MAX_ATTEMPTS = 3;

export class JobberGraphqlError extends Error {
  constructor(readonly errors: JobberGraphqlErrorShape[]) {
    super(errors.map((error) => error.message).join('; ') || 'jobber graphql error');
  }
}

export class JobberThrottledError extends Error {}

export interface QueryResult<T> {
  data: T;
  cost: number | null;
}

@Injectable()
export class JobberClient {
  private readonly logger = new Logger(JobberClient.name);

  constructor(private readonly connections: ConnectionsService) {}

  private get apiVersion(): string {
    return optionalEnv('JOBBER_API_VERSION') ?? '2025-04-16';
  }

  async query<T>(
    orgId: string,
    connectionId: string,
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<QueryResult<T>> {
    const token = await this.connections.accessToken(orgId, connectionId);
    return this.execute<T>(token, query, variables);
  }

  /** Used before a connection exists, e.g. to read the account id after OAuth. */
  async withToken<T>(accessToken: string, query: string, variables: Record<string, unknown> = {}) {
    return this.execute<T>(accessToken, query, variables);
  }

  async fetchAccount(accessToken: string): Promise<{ id: string; name: string | null }> {
    const result = await this.execute<{ account: { id: string; name?: string | null } }>(
      accessToken,
      ACCOUNT_QUERY,
    );
    return { id: result.data.account.id, name: result.data.account.name ?? null };
  }

  /**
   * Reports which of the fields this app relies on actually exist. Run it after
   * connecting: the query shapes were written from documentation, not from a
   * live introspection.
   */
  async probe(orgId: string, connectionId: string): Promise<Record<string, { missing: string[] }>> {
    const result = await this.query<{
      __schema: { types: { name: string; fields: { name: string }[] | null }[] };
    }>(orgId, connectionId, PROBE_QUERY);

    const types = new Map(result.data.__schema.types.map((type) => [type.name, type.fields ?? []]));
    const report: Record<string, { missing: string[] }> = {};
    for (const [typeName, fields] of Object.entries(PROBE_TYPES)) {
      const available = new Set((types.get(typeName) ?? []).map((field) => field.name));
      report[typeName] = { missing: fields.filter((field) => !available.has(field)) };
    }
    return report;
  }

  private async execute<T>(
    token: string,
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<QueryResult<T>> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-jobber-graphql-version': this.apiVersion,
        },
        body: JSON.stringify({ query, variables }),
      });

      const payload = (await response.json().catch(() => ({}))) as JobberGraphqlResponse<T>;
      const errors = payload.errors ?? [];
      const cost = payload.extensions?.cost?.actualQueryCost ?? null;

      const throttled = errors.some((error) => error.extensions?.code === 'THROTTLED');
      if (throttled && attempt < MAX_ATTEMPTS) {
        const waitMs = 500 * attempt;
        this.logger.warn(`jobber throttled, retrying in ${waitMs}ms`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }

      if (!response.ok) {
        throw new JobberGraphqlError(
          errors.length > 0 ? errors : [{ message: `jobber http ${response.status}` }],
        );
      }
      if (errors.length > 0) {
        throw new JobberGraphqlError(errors);
      }
      if (!payload.data) {
        throw new JobberGraphqlError([{ message: 'jobber returned no data' }]);
      }

      if (cost !== null) {
        const throttle = payload.extensions?.cost?.throttleStatus;
        if (throttle && typeof throttle.currentlyAvailable === 'number' && throttle.currentlyAvailable < 200) {
          this.logger.warn(`jobber budget low: ${throttle.currentlyAvailable} points available`);
        }
      }

      return { data: payload.data, cost };
    }

    throw new JobberThrottledError('jobber throttled after retries');
  }
}
