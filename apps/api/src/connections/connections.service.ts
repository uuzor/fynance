import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { optionalEnv, requireEnv } from '../config/env.js';
import { TokenCipher } from '../crypto/token-cipher.js';
import { DbService } from '../db/db.service.js';

const AUTHORIZE_URL = 'https://api.getjobber.com/api/oauth/authorize';
const TOKEN_URL = 'https://api.getjobber.com/api/oauth/token';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export interface JobberTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[];
}

function classifyTokenError(text: string): string | null {
  const lower = text.toLowerCase();
  if (lower.includes('authorization code was not valid')) return 'invalid_grant';
  if (lower.includes('client id and secret do not match')) return 'invalid_client';
  return null;
}

export class JobberAuthError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface CredentialRow {
  access_token_ciphertext: Buffer;
  refresh_token_ciphertext: Buffer | null;
  access_token_expires_at: Date | null;
  key_version: number;
}

export interface ConnectionRow {
  id: string;
  provider: string;
  external_account_id: string;
  display_name: string | null;
  status: string;
  scopes: string[];
  last_synced_at: Date | null;
}

@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);
  private cipher: TokenCipher | null = null;

  constructor(private readonly db: DbService) {}

  private get clientId(): string {
    return requireEnv('JOBBER_CLIENT_ID');
  }

  private get clientSecret(): string {
    return requireEnv('JOBBER_CLIENT_SECRET');
  }

  private get redirectUri(): string {
    return (
      optionalEnv('JOBBER_REDIRECT_URI') ??
      `${optionalEnv('APP_BASE_URL') ?? 'http://localhost:3001'}/api/oauth/jobber/callback`
    );
  }

  private tokenCipher(): TokenCipher {
    this.cipher ??= TokenCipher.fromEnv();
    return this.cipher;
  }

  /** PKCE S256 plus a single-use state row, so a replayed callback fails. */
  async createAuthorization(orgId: string): Promise<{ url: string; state: string }> {
    const nonce = randomBytes(24).toString('hex');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = `${orgId}.${nonce}`;

    await this.db.withOrg(orgId, async (client) => {
      await client.query('delete from oauth_state where expires_at <= now()');
      await client.query(
        `insert into oauth_state (state, org_id, provider, code_verifier, redirect_uri)
         values ($1, $2, 'jobber', $3, $4)`,
        [state, orgId, verifier, this.redirectUri],
      );
    });

    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return { url: url.toString(), state };
  }

  /**
   * Exchanges the code and stores the connection. The account is read from the
   * API because the token response does not identify it.
   */
  async completeAuthorization(
    code: string,
    state: string,
    fetchAccount: (accessToken: string) => Promise<{ id: string; name: string | null }>,
  ): Promise<{ orgId: string; connectionId: string }> {
    const orgId = state.split('.')[0];
    if (!orgId) throw new UnauthorizedException('malformed state');

    const pending = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{ code_verifier: string; redirect_uri: string }>(
        `delete from oauth_state
          where state = $1 and provider = 'jobber' and expires_at > now()
          returning code_verifier, redirect_uri`,
        [state],
      );
      return result.rows[0] ?? null;
    });
    if (!pending) throw new UnauthorizedException('unknown or expired state');

    const tokens = await this.exchange({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirect_uri,
      code_verifier: pending.code_verifier,
    });

    const account = await fetchAccount(tokens.accessToken);

    const connectionId = await this.db.withOrg(orgId, async (client) => {
      const connection = await client.query<{ id: string }>(
        `insert into connection
           (org_id, provider, external_account_id, display_name, status, scopes, api_version,
            connected_at)
         values ($1, 'jobber', $2, $3, 'active', $4, $5, now())
         on conflict (org_id, provider, external_account_id) do update
           set display_name = excluded.display_name,
               status = 'active',
               scopes = excluded.scopes,
               api_version = excluded.api_version,
               connected_at = coalesce(connection.connected_at, now()),
               updated_at = now()
         returning id`,
        [
          orgId,
          account.id,
          account.name,
          tokens.scopes,
          optionalEnv('JOBBER_API_VERSION') ?? '2025-04-16',
        ],
      );
      const id = connection.rows[0].id;
      await this.storeCredential(client, orgId, id, tokens);
      return id;
    });

    this.logger.log(`jobber connection ${connectionId} active for org ${orgId}`);
    return { orgId, connectionId };
  }

  async list(orgId: string): Promise<ConnectionRow[]> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<ConnectionRow>(
        `select id, provider::text, external_account_id, display_name, status::text, scopes,
                last_synced_at
           from connection
          order by created_at`,
      );
      return result.rows;
    });
  }

  async findJobberConnection(orgId: string): Promise<ConnectionRow | null> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<ConnectionRow>(
        `select id, provider::text, external_account_id, display_name, status::text, scopes,
                last_synced_at
           from connection
          where provider = 'jobber' and status = 'active'
          order by created_at
          limit 1`,
      );
      return result.rows[0] ?? null;
    });
  }

  /** Returns a usable access token, refreshing it when it is close to expiry. */
  async accessToken(orgId: string, connectionId: string): Promise<string> {
    const credential = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<CredentialRow>(
        `select access_token_ciphertext, refresh_token_ciphertext, access_token_expires_at,
                key_version
           from connection_credential
          where connection_id = $1`,
        [connectionId],
      );
      return result.rows[0] ?? null;
    });
    if (!credential) throw new JobberAuthError('connection has no credential', 'missing_credential');

    const expiresAt = credential.access_token_expires_at?.getTime() ?? 0;
    const cipher = this.tokenCipher();
    const refreshToken = credential.refresh_token_ciphertext
      ? cipher.decrypt(credential.refresh_token_ciphertext)
      : null;

    if (expiresAt - REFRESH_MARGIN_MS > Date.now()) {
      return cipher.decrypt(credential.access_token_ciphertext);
    }
    if (!refreshToken) {
      await this.markNeedsReauth(orgId, connectionId);
      throw new JobberAuthError('access token expired and no refresh token', 'reauth_required');
    }

    let tokens: JobberTokens;
    try {
      tokens = await this.exchange({ grant_type: 'refresh_token', refresh_token: refreshToken });
    } catch (error) {
      if (error instanceof JobberAuthError && error.code === 'invalid_grant') {
        await this.markNeedsReauth(orgId, connectionId);
      }
      throw error;
    }

    await this.db.withOrg(orgId, async (client) => {
      await this.storeCredential(client, orgId, connectionId, {
        ...tokens,
        refreshToken: tokens.refreshToken ?? refreshToken,
      });
    });
    this.logger.log(`refreshed jobber token for connection ${connectionId}`);
    return tokens.accessToken;
  }

  async revoke(orgId: string, connectionId: string): Promise<void> {
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `update connection set status = 'revoked', updated_at = now() where id = $1`,
        [connectionId],
      );
      await client.query('delete from connection_credential where connection_id = $1', [
        connectionId,
      ]);
    });
  }

  async markNeedsReauth(orgId: string, connectionId: string): Promise<void> {
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `update connection set status = 'needs_reauth', updated_at = now() where id = $1`,
        [connectionId],
      );
    });
  }

  private async storeCredential(
    client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
    orgId: string,
    connectionId: string,
    tokens: JobberTokens,
  ): Promise<void> {
    const cipher = this.tokenCipher();
    await client.query(
      `insert into connection_credential
         (org_id, connection_id, key_version, access_token_ciphertext, refresh_token_ciphertext,
          access_token_expires_at, rotated_at)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (connection_id) do update
         set key_version = excluded.key_version,
             access_token_ciphertext = excluded.access_token_ciphertext,
             refresh_token_ciphertext = excluded.refresh_token_ciphertext,
             access_token_expires_at = excluded.access_token_expires_at,
             rotated_at = now()`,
      [
        orgId,
        connectionId,
        cipher.keyVersion,
        cipher.encrypt(tokens.accessToken),
        tokens.refreshToken ? cipher.encrypt(tokens.refreshToken) : null,
        tokens.expiresAt,
      ],
    );
  }

  private async exchange(
    params:
      | { grant_type: 'authorization_code'; code: string; redirect_uri: string; code_verifier: string }
      | { grant_type: 'refresh_token'; refresh_token: string },
  ): Promise<JobberTokens> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      ...params,
    });

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });

    // Jobber answers errors as plain text ("The provided authorization code was
    // not valid.") rather than the OAuth JSON error object.
    const text = await response.text();
    let payload: TokenResponse = {};
    try {
      payload = JSON.parse(text) as TokenResponse;
    } catch {
      payload = {};
    }

    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? classifyTokenError(text) ?? `http_${response.status}`;
      const detail = payload.error_description ?? (text.slice(0, 200) || 'no body');
      throw new JobberAuthError(`jobber token request failed (${code}): ${detail}`, code);
    }

    const expiresIn = payload.expires_in ?? 3600;
    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: payload.scope ? payload.scope.split(' ') : [],
    };
  }
}
