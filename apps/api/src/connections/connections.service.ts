import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { optionalEnv, requireEnv } from '../config/env.js';
import { TokenCipher } from '../crypto/token-cipher.js';
import { ConvexService } from '../db/convex.service.js';
import { providerConfig } from './provider-config.js';

const AUTHORIZE_URL = 'https://api.getjobber.com/api/oauth/authorize';
const TOKEN_URL = 'https://api.getjobber.com/api/oauth/token';
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const QBO_TOKEN_URL =
  'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const QBO_AUTHORIZE_URL = 'https://appcenter.intuit.com/connect/oauth2';
const QBO_SCOPE = 'com.intuit.quickbooks.accounting';
const DEFAULT_RETURN_TO = '/app/connections';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Browser return paths stay app-relative so OAuth cannot become an open redirect. */
export function normaliseReturnTo(value: unknown): string {
  if (value === undefined || value === null || value === '')
    return DEFAULT_RETURN_TO;
  if (
    typeof value !== 'string' ||
    value.length > 300 ||
    !/^\/(?!\/)[^\s\\]*$/.test(value)
  ) {
    throw new BadRequestException('returnTo must be an app-relative path');
  }
  return value;
}

export interface JobberTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[];
}

function classifyTokenError(text: string): string | null {
  const lower = text.toLowerCase();
  if (lower.includes('authorization code was not valid'))
    return 'invalid_grant';
  if (lower.includes('client id and secret do not match'))
    return 'invalid_client';
  return null;
}

export class QuickBooksAuthError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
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

export interface ConnectionHealthDto {
  id: string;
  name: string;
  role: string;
  permission: string;
  status: string;
  configured: boolean;
  connectionId: string | null;
  lastSyncAt: string | null;
  probes: { label: string; result: string; ok: boolean }[];
}

interface RunRow {
  connection_id: string;
  resource: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  stats: unknown;
}

interface CountRow {
  jobs: string;
  workers: string;
  on_site: string;
  purchases: string;
  vendors: string;
  writebacks: string;
  sms_messages: string;
  whatsapp_messages: string;
}

export interface ConnectionRow {
  id: string;
  provider: string;
  external_account_id: string;
  display_name: string | null;
  status: string;
  scopes: string[];
  capabilities?: Record<string, unknown>;
  last_synced_at: string | null;
}

@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);
  private cipher: TokenCipher | null = null;

  constructor(private readonly convex: ConvexService) {}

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
  async createAuthorization(
    orgId: string,
    returnToInput?: unknown,
  ): Promise<{ url: string; state: string }> {
    if (!providerConfig().jobber) {
      throw new ServiceUnavailableException(
        'Jobber is not configured on this server',
      );
    }
    const returnTo = normaliseReturnTo(returnToInput);
    const nonce = randomBytes(24).toString('hex');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = `${orgId}.${nonce}`;

    await this.convex.mutation('connections:createState', {
      state,
      orgId,
      provider: 'jobber',
      codeVerifier: verifier,
      redirectUri: this.redirectUri,
      returnTo,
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
    fetchAccount: (
      accessToken: string,
    ) => Promise<{ id: string; name: string | null }>,
  ): Promise<{ orgId: string; connectionId: string; returnTo: string }> {
    const orgId = state.split('.')[0];
    if (!orgId) throw new UnauthorizedException('malformed state');

    const pending = await this.convex.mutation<{
      org_id: string;
      code_verifier: string;
      redirect_uri: string;
      return_to: string;
    } | null>('connections:consumeState', { state, provider: 'jobber' });
    if (!pending) throw new UnauthorizedException('unknown or expired state');

    const tokens = await this.exchange({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirect_uri,
      code_verifier: pending.code_verifier,
    });

    const account = await fetchAccount(tokens.accessToken);

    const connectionId = await this.convex.mutation<string>(
      'connections:upsertConnection',
      {
        orgId,
        provider: 'jobber',
        externalAccountId: account.id,
        displayName: account.name,
        scopes: tokens.scopes,
        apiVersion: optionalEnv('JOBBER_API_VERSION') ?? '2025-04-16',
        onboardingStep: 'jobber',
      },
    );
    await this.storeCredential(orgId, connectionId, tokens);

    this.logger.log(
      `jobber connection ${connectionId} active for org ${orgId}`,
    );
    return {
      orgId,
      connectionId,
      returnTo: normaliseReturnTo(pending.return_to),
    };
  }

  /**
   * Read the stored return path before consuming OAuth state, so a denied or
   * failed callback still sends the browser back to the screen that started it.
   */
  async returnToForState(state: string | undefined): Promise<string> {
    if (!state) return DEFAULT_RETURN_TO;
    const orgId = state.split('.')[0];
    if (!orgId || !UUID.test(orgId)) return DEFAULT_RETURN_TO;
    try {
      const stored = await this.convex.query<string | null>(
        'connections:stateReturnTo',
        { state },
      );
      if (
        typeof stored === 'string' &&
        stored.length <= 300 &&
        /^\/(?!\/)[^\s\\]*$/.test(stored)
      ) {
        return stored;
      }
      return DEFAULT_RETURN_TO;
    } catch {
      return DEFAULT_RETURN_TO;
    }
  }

  private get quickBooksRedirectUri(): string {
    return (
      optionalEnv('QBO_REDIRECT_URI') ??
      `${optionalEnv('APP_BASE_URL') ?? 'http://localhost:3001'}/api/oauth/quickbooks/callback`
    );
  }

  /** QuickBooks Online OAuth2 consent URL with a single-use state row. */
  async createQuickBooksAuthorization(
    orgId: string,
    returnToInput?: unknown,
  ): Promise<{ url: string; state: string }> {
    if (!providerConfig().quickbooks) {
      throw new ServiceUnavailableException(
        'QuickBooks is not configured on this server',
      );
    }
    const returnTo = normaliseReturnTo(returnToInput);
    const nonce = randomBytes(24).toString('hex');
    const verifier = randomBytes(48).toString('base64url');
    const state = `${orgId}.${nonce}`;
    const redirectUri = this.quickBooksRedirectUri;

    await this.convex.mutation('connections:createState', {
      state,
      orgId,
      provider: 'quickbooks',
      codeVerifier: verifier,
      redirectUri,
      returnTo,
    });

    const url = new URL(QBO_AUTHORIZE_URL);
    url.searchParams.set('client_id', this.quickBooksClientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', QBO_SCOPE);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return { url: url.toString(), state };
  }

  /** Exchange the QuickBooks code for tokens and store the company connection. */
  async completeQuickBooksAuthorization(
    code: string,
    state: string,
    realmId: string | undefined,
  ): Promise<{ orgId: string; connectionId: string; returnTo: string }> {
    if (!realmId || !/^\d{1,20}$/.test(realmId)) {
      throw new UnauthorizedException('missing or invalid QuickBooks realmId');
    }
    const orgId = state.split('.')[0];
    if (!orgId) throw new UnauthorizedException('malformed state');

    const pending = await this.convex.mutation<{
      org_id: string;
      redirect_uri: string;
      return_to: string;
    } | null>('connections:consumeState', { state, provider: 'quickbooks' });
    if (!pending) throw new UnauthorizedException('unknown or expired state');

    const tokens = await this.exchangeQuickBooksToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirect_uri,
    });

    const connectionId = await this.convex.mutation<string>(
      'connections:upsertConnection',
      {
        orgId,
        provider: 'quickbooks',
        externalAccountId: realmId,
        displayName: 'QuickBooks Online',
        scopes: tokens.scopes.length > 0 ? tokens.scopes : [QBO_SCOPE],
        apiVersion: null,
        onboardingStep: 'quickbooks',
      },
    );
    await this.storeCredential(orgId, connectionId, tokens);

    this.logger.log(
      `quickbooks connection ${connectionId} active for org ${orgId}`,
    );
    return {
      orgId,
      connectionId,
      returnTo: normaliseReturnTo(pending.return_to),
    };
  }

  async list(orgId: string): Promise<ConnectionRow[]> {
    return await this.convex.query<ConnectionRow[]>('connections:list', {
      orgId,
    });
  }

  async findJobberConnection(orgId: string): Promise<ConnectionRow | null> {
    return await this.convex.query<ConnectionRow | null>('connections:find', {
      orgId,
      provider: 'jobber',
      activeOnly: true,
    });
  }

  async findConnection(
    orgId: string,
    connectionId: string,
  ): Promise<
    (ConnectionRow & { capabilities: Record<string, unknown> }) | null
  > {
    return await this.convex.query<
      (ConnectionRow & { capabilities: Record<string, unknown> }) | null
    >('connections:find', { orgId, connectionId });
  }

  async findQuickBooksConnection(
    orgId: string,
  ): Promise<
    (ConnectionRow & { capabilities: Record<string, unknown> }) | null
  > {
    return await this.convex.query<
      (ConnectionRow & { capabilities: Record<string, unknown> }) | null
    >('connections:find', { orgId, provider: 'quickbooks', activeOnly: true });
  }

  private get quickBooksClientId(): string {
    return optionalEnv('QBO_CLIENT_ID') ?? requireEnv('QUICKBOOKS_CLIENT_ID');
  }

  private get quickBooksClientSecret(): string {
    return (
      optionalEnv('QBO_CLIENT_SECRET') ?? requireEnv('QUICKBOOKS_CLIENT_SECRET')
    );
  }

  /** Returns a usable QuickBooks access token, refreshing it near expiry. */
  async quickbooksAccessToken(
    orgId: string,
    connectionId: string,
  ): Promise<string> {
    const credential = await this.convex.query<{
      access_token_ciphertext: string;
      refresh_token_ciphertext: string | null;
      access_token_expires_at: string | null;
      key_version: number;
    } | null>('connections:credential', { orgId, connectionId });
    if (!credential) {
      throw new QuickBooksAuthError(
        'QuickBooks connection has no credential; seeded reads are used until OAuth is connected',
        'missing_credential',
      );
    }

    const expiresAt = credential.access_token_expires_at
      ? new Date(credential.access_token_expires_at).getTime()
      : 0;
    const cipher = this.tokenCipher();
    const refreshToken = credential.refresh_token_ciphertext
      ? this.decryptToken(credential.refresh_token_ciphertext)
      : null;

    if (expiresAt - REFRESH_MARGIN_MS > Date.now()) {
      return this.decryptToken(credential.access_token_ciphertext);
    }
    if (!refreshToken) {
      await this.markNeedsReauth(orgId, connectionId);
      throw new QuickBooksAuthError(
        'QuickBooks access token expired and no refresh token is stored',
        'reauth_required',
      );
    }

    let tokens: JobberTokens;
    try {
      tokens = await this.exchangeQuickBooksToken({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      });
    } catch (error) {
      if (
        error instanceof QuickBooksAuthError &&
        error.code === 'invalid_grant'
      ) {
        await this.markNeedsReauth(orgId, connectionId);
      }
      throw error;
    }

    await this.storeCredential(orgId, connectionId, {
      ...tokens,
      refreshToken: tokens.refreshToken ?? refreshToken,
    });
    this.logger.log(
      `refreshed QuickBooks token for connection ${connectionId}`,
    );
    return tokens.accessToken;
  }

  private async exchangeQuickBooksToken(
    params:
      | { grant_type: 'authorization_code'; code: string; redirect_uri: string }
      | { grant_type: 'refresh_token'; refresh_token: string },
  ): Promise<JobberTokens> {
    const basic = Buffer.from(
      `${this.quickBooksClientId}:${this.quickBooksClientSecret}`,
    ).toString('base64');
    const response = await fetch(QBO_TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams(params),
    });

    const text = await response.text();
    let payload: TokenResponse = {};
    try {
      payload = JSON.parse(text) as TokenResponse;
    } catch {
      payload = {};
    }
    if (!response.ok || !payload.access_token) {
      const code = payload.error ?? `http_${response.status}`;
      const detail =
        payload.error_description ?? (text.slice(0, 200) || 'no body');
      throw new QuickBooksAuthError(
        `QuickBooks token request failed (${code}): ${detail}`,
        code,
      );
    }
    const expiresIn = payload.expires_in ?? 3600;
    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: payload.scope ? payload.scope.split(' ') : [],
    };
  }

  /** Returns a usable access token, refreshing it when it is close to expiry. */
  async accessToken(orgId: string, connectionId: string): Promise<string> {
    const credential = await this.convex.query<{
      access_token_ciphertext: string;
      refresh_token_ciphertext: string | null;
      access_token_expires_at: string | null;
      key_version: number;
    } | null>('connections:credential', { orgId, connectionId });
    if (!credential)
      throw new JobberAuthError(
        'connection has no credential',
        'missing_credential',
      );

    const expiresAt = credential.access_token_expires_at
      ? new Date(credential.access_token_expires_at).getTime()
      : 0;
    const cipher = this.tokenCipher();
    const refreshToken = credential.refresh_token_ciphertext
      ? this.decryptToken(credential.refresh_token_ciphertext)
      : null;

    if (expiresAt - REFRESH_MARGIN_MS > Date.now()) {
      return this.decryptToken(credential.access_token_ciphertext);
    }
    if (!refreshToken) {
      await this.markNeedsReauth(orgId, connectionId);
      throw new JobberAuthError(
        'access token expired and no refresh token',
        'reauth_required',
      );
    }

    let tokens: JobberTokens;
    try {
      tokens = await this.exchange({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      });
    } catch (error) {
      if (error instanceof JobberAuthError && error.code === 'invalid_grant') {
        await this.markNeedsReauth(orgId, connectionId);
      }
      throw error;
    }

    await this.storeCredential(orgId, connectionId, {
      ...tokens,
      refreshToken: tokens.refreshToken ?? refreshToken,
    });
    this.logger.log(`refreshed jobber token for connection ${connectionId}`);
    return tokens.accessToken;
  }

  async revoke(orgId: string, connectionId: string): Promise<void> {
    await this.convex.mutation('connections:setStatus', {
      orgId,
      connectionId,
      status: 'revoked',
      deleteCredential: true,
    });
  }

  async markNeedsReauth(orgId: string, connectionId: string): Promise<void> {
    await this.convex.mutation('connections:setStatus', {
      orgId,
      connectionId,
      status: 'needs_reauth',
    });
  }

  private decryptToken(value: string): string {
    return this.tokenCipher().decrypt(Buffer.from(value, 'base64'));
  }

  private async storeCredential(
    orgId: string,
    connectionId: string,
    tokens: JobberTokens,
  ): Promise<void> {
    const cipher = this.tokenCipher();
    await this.convex.mutation('connections:storeCredential', {
      orgId,
      connectionId,
      keyVersion: cipher.keyVersion,
      accessTokenCiphertext: cipher
        .encrypt(tokens.accessToken)
        .toString('base64'),
      refreshTokenCiphertext: tokens.refreshToken
        ? cipher.encrypt(tokens.refreshToken).toString('base64')
        : null,
      accessTokenExpiresAt: tokens.expiresAt.toISOString(),
    });
  }

  private async exchange(
    params:
      | {
          grant_type: 'authorization_code';
          code: string;
          redirect_uri: string;
          code_verifier: string;
        }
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
      const code =
        payload.error ?? classifyTokenError(text) ?? `http_${response.status}`;
      const detail =
        payload.error_description ?? (text.slice(0, 200) || 'no body');
      throw new JobberAuthError(
        `jobber token request failed (${code}): ${detail}`,
        code,
      );
    }

    const expiresIn = payload.expires_in ?? 3600;
    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: payload.scope ? payload.scope.split(' ') : [],
    };
  }
  /**
   * Provider health for the connections screen. Probes read counts the adapter
   * already depends on instead of making live provider calls.
   */
  async health(orgId: string): Promise<ConnectionHealthDto[]> {
    const data = await this.convex.query<{
      connections: ConnectionRow[];
      runs: RunRow[];
      counts: Record<string, number>;
    }>('connections:health', { orgId });
    const values = data.counts;
    const runMap = new Map(
      data.runs.map((row) => [`${row.connection_id}:${row.resource}`, row]),
    );
    const byProvider = new Map(
      data.connections.map((row) => [row.provider, row]),
    );
    const jobber = byProvider.get('jobber');
    const qbo = byProvider.get('quickbooks');
    const jobberRuns = jobber
      ? ['jobs', 'expenses', 'timesheets'].map((resource) =>
          runMap.get(`${jobber.id}:${resource}`),
        )
      : [];
    const config = providerConfig();
    const jobberOk = Boolean(jobber && jobber.status === 'active');
    const qboOk = Boolean(qbo && qbo.status === 'active');
    const smsConfigured = config.sms;
    const whatsappConfigured = config.whatsapp;
    const connectionStatus = (row: ConnectionRow | undefined): string => {
      if (!row) return 'Not connected';
      if (row.status === 'active') return 'Connected';
      if (row.status === 'needs_reauth') return 'Needs reauth';
      return 'Not connected';
    };

    return [
      {
        id: 'jobber',
        name: 'Jobber',
        role: 'Jobs, crew, visits and timesheets. Scheduling stays in Jobber.',
        permission:
          'Read jobs, crew and expenses. Never changes your schedule.',
        status: connectionStatus(jobber),
        configured: config.jobber,
        connectionId: jobber?.id ?? null,
        lastSyncAt: jobber?.last_synced_at ?? null,
        probes: [
          {
            label: 'Read jobs',
            result: `${values.jobs} jobs · ${values.on_site} crew on site`,
            ok: jobberOk && Number(values.jobs) > 0,
          },
          {
            label: 'Read crew',
            result: `${values.workers} active crew`,
            ok: jobberOk && Number(values.workers) > 0,
          },
          {
            label: 'Read timesheets',
            result: jobberRuns.some((run) => run?.status === 'succeeded')
              ? 'Last sync succeeded'
              : 'No successful sync yet',
            ok:
              jobberOk && jobberRuns.some((run) => run?.status === 'succeeded'),
          },
          {
            label: 'Write schedule',
            result: 'Not requested — scheduling stays in Jobber',
            ok: false,
          },
        ],
      },
      {
        id: 'qbo',
        name: 'QuickBooks Online',
        role: 'Purchases arrive as card charges. Approved costs go back as one batch.',
        permission: 'Read purchases. Adds job costs you approve only.',
        status: connectionStatus(qbo),
        configured: config.quickbooks,
        connectionId: qbo?.id ?? null,
        lastSyncAt: qbo?.last_synced_at ?? null,
        probes: [
          {
            label: 'Read purchases',
            result: `${values.purchases} purchases · ${values.vendors} vendors`,
            ok: qboOk && Number(values.purchases) > 0,
          },
          {
            label: 'Read vendors',
            result: `${values.vendors} matched suppliers`,
            ok: qboOk,
          },
          {
            label: 'Write job costs',
            result:
              Number(values.writebacks) > 0
                ? `${values.writebacks} completed write-backs`
                : 'Batch only · nothing sent yet',
            ok: qboOk,
          },
        ],
      },
      {
        id: 'sms',
        name: 'Twilio SMS',
        role: 'Crew capture over SMS. Requires 10DLC registration.',
        permission: 'Crew opt in with YES. One reminder a day, quiet hours.',
        status: smsConfigured ? 'Configured' : 'Not configured',
        configured: smsConfigured,
        connectionId: null,
        lastSyncAt: null,
        probes: [
          {
            label: 'Credentials',
            result: smsConfigured
              ? 'Twilio account and auth token set'
              : 'TWILIO_* env is incomplete',
            ok: smsConfigured,
          },
          {
            label: 'Messages received',
            result: `${values.sms_messages} SMS messages`,
            ok: Number(values.sms_messages) > 0,
          },
        ],
      },
      {
        id: 'whatsapp',
        name: 'WhatsApp Business',
        role: 'Owned number and templates for crew capture.',
        permission: 'Outside 24h needs an approved template.',
        status: whatsappConfigured ? 'Configured' : 'Not configured',
        configured: whatsappConfigured,
        connectionId: null,
        lastSyncAt: null,
        probes: [
          {
            label: 'Credentials',
            result: whatsappConfigured
              ? 'WhatsApp token and phone number set'
              : 'WHATSAPP_* env is incomplete',
            ok: whatsappConfigured,
          },
          {
            label: 'Messages received',
            result: `${values.whatsapp_messages} WhatsApp messages`,
            ok: Number(values.whatsapp_messages) > 0,
          },
        ],
      },
    ];
  }
}
