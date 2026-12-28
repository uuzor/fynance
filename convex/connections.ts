import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  deleteAll,
  getByUuid,
  manyBy,
  markOnboardingStepCompleted,
  newId,
  nowIso,
  oneBy,
} from './lib';

const nullableString = v.union(v.string(), v.null());

function connectionDto(row: any) {
  return {
    id: row.id,
    provider: row.provider,
    external_account_id: row.external_account_id,
    display_name: row.display_name,
    status: row.status,
    scopes: row.scopes,
    capabilities: row.capabilities,
    last_synced_at: row.last_synced_at,
  };
}

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const rows = await byOrg(ctx, 'connection', args.orgId);
    return rows
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .map(connectionDto);
  },
});

export const find = query({
  args: {
    orgId: v.string(),
    provider: v.optional(nullableString),
    connectionId: v.optional(nullableString),
    activeOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    let rows = await byOrg(ctx, 'connection', args.orgId);
    if (args.connectionId) rows = rows.filter((row) => row.id === args.connectionId);
    if (args.provider) rows = rows.filter((row) => row.provider === args.provider);
    if (args.activeOnly) rows = rows.filter((row) => row.status === 'active');
    rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return rows[0] ? connectionDto(rows[0]) : null;
  },
});

export const createState = mutation({
  args: {
    state: v.string(),
    orgId: v.string(),
    provider: v.string(),
    codeVerifier: v.string(),
    redirectUri: v.string(),
    returnTo: v.string(),
  },
  handler: async (ctx, args) => {
    const now = nowIso();
    const expired = (await ctx.db.query('oauth_state').collect()).filter(
      (row: any) => row.expires_at <= now,
    );
    await deleteAll(ctx, expired);
    await ctx.db.insert('oauth_state', {
      state: args.state,
      org_id: args.orgId,
      provider: args.provider,
      code_verifier: args.codeVerifier,
      redirect_uri: args.redirectUri,
      return_to: args.returnTo,
      created_at: now,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
  },
});

export const stateReturnTo = query({
  args: { state: v.string() },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, 'oauth_state', 'by_state', { state: args.state });
    return row?.return_to ?? null;
  },
});

export const consumeState = mutation({
  args: { state: v.string(), provider: v.string() },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, 'oauth_state', 'by_state', { state: args.state });
    if (!row || row.provider !== args.provider || row.expires_at <= nowIso()) {
      return null;
    }
    await ctx.db.delete(row._id);
    return {
      org_id: row.org_id,
      code_verifier: row.code_verifier,
      redirect_uri: row.redirect_uri,
      return_to: row.return_to,
    };
  },
});

export const upsertConnection = mutation({
  args: {
    orgId: v.string(),
    provider: v.string(),
    externalAccountId: v.string(),
    displayName: nullableString,
    scopes: v.array(v.string()),
    apiVersion: nullableString,
    capabilities: v.optional(v.any()),
    onboardingStep: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, 'connection', 'by_org_provider_account', {
      org_id: args.orgId,
      provider: args.provider,
      external_account_id: args.externalAccountId,
    });
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        display_name: args.displayName,
        status: 'active',
        scopes: args.scopes,
        api_version: args.apiVersion,
        capabilities: args.capabilities ?? existing.capabilities,
        connected_at: existing.connected_at ?? now,
        updated_at: now,
      });
      if (args.onboardingStep) {
        await markOnboardingStepCompleted(ctx, args.orgId, args.onboardingStep);
      }
      return existing.id;
    }
    const id = newId();
    await ctx.db.insert('connection', {
      id,
      org_id: args.orgId,
      provider: args.provider,
      external_account_id: args.externalAccountId,
      display_name: args.displayName,
      status: 'active',
      scopes: args.scopes,
      api_version: args.apiVersion,
      capabilities: args.capabilities ?? {},
      connected_at: now,
      last_synced_at: null,
      created_at: now,
      updated_at: now,
    });
    if (args.onboardingStep) {
      await markOnboardingStepCompleted(ctx, args.orgId, args.onboardingStep);
    }
    return id;
  },
});

export const storeCredential = mutation({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    keyVersion: v.number(),
    accessTokenCiphertext: v.string(),
    refreshTokenCiphertext: nullableString,
    accessTokenExpiresAt: nullableString,
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, 'connection_credential', 'by_connection', {
      connection_id: args.connectionId,
    });
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        key_version: args.keyVersion,
        access_token_ciphertext: args.accessTokenCiphertext,
        refresh_token_ciphertext: args.refreshTokenCiphertext,
        access_token_expires_at: args.accessTokenExpiresAt,
        rotated_at: now,
      });
      return;
    }
    await ctx.db.insert('connection_credential', {
      id: newId(),
      org_id: args.orgId,
      connection_id: args.connectionId,
      key_version: args.keyVersion,
      access_token_ciphertext: args.accessTokenCiphertext,
      refresh_token_ciphertext: args.refreshTokenCiphertext,
      access_token_expires_at: args.accessTokenExpiresAt,
      refresh_token_expires_at: null,
      rotated_at: now,
      created_at: now,
    });
  },
});

export const credential = query({
  args: { orgId: v.string(), connectionId: v.string() },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, 'connection_credential', 'by_connection', {
      connection_id: args.connectionId,
    });
    if (!row || row.org_id !== args.orgId) return null;
    return {
      access_token_ciphertext: row.access_token_ciphertext,
      refresh_token_ciphertext: row.refresh_token_ciphertext,
      access_token_expires_at: row.access_token_expires_at,
      key_version: row.key_version,
    };
  },
});

export const setStatus = mutation({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    status: v.string(),
    deleteCredential: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'connection', args.connectionId);
    if (!row || row.org_id !== args.orgId) return false;
    await ctx.db.patch(row._id, { status: args.status, updated_at: nowIso() });
    if (args.deleteCredential) {
      const credentials = await manyBy(ctx, 'connection_credential', 'by_connection', {
        connection_id: args.connectionId,
      });
      await deleteAll(ctx, credentials);
    }
    return true;
  },
});

export const touchSynced = mutation({
  args: { orgId: v.string(), connectionId: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'connection', args.connectionId);
    if (row && row.org_id === args.orgId) {
      await ctx.db.patch(row._id, { last_synced_at: nowIso(), updated_at: nowIso() });
    }
  },
});

export const health = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const [connections, runs, jobs, workers, visits, assignments, costs, vendors, writebacks, messages] =
      await Promise.all([
        byOrg(ctx, 'connection', args.orgId),
        byOrg(ctx, 'sync_run', args.orgId),
        byOrg(ctx, 'job', args.orgId),
        byOrg(ctx, 'worker', args.orgId),
        byOrg(ctx, 'job_visit', args.orgId),
        byOrg(ctx, 'visit_assignment', args.orgId),
        byOrg(ctx, 'cost_record', args.orgId),
        byOrg(ctx, 'vendor', args.orgId),
        byOrg(ctx, 'write_back', args.orgId),
        byOrg(ctx, 'channel_message', args.orgId),
      ]);
    const openVisits = new Set(
      visits.filter((row) => !row.end_at).map((row) => row.id),
    );
    return {
      connections: connections.map(connectionDto),
      runs: runs
        .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
        .map((row) => ({
          connection_id: row.connection_id,
          resource: row.resource,
          status: row.status,
          started_at: row.started_at,
          finished_at: row.finished_at,
          stats: row.stats,
        })),
      counts: {
        jobs: jobs.length,
        workers: workers.filter((row) => row.is_active).length,
        on_site: assignments.filter((row) => openVisits.has(row.visit_id)).length,
        purchases: costs.filter((row) => row.source === 'qbo').length,
        vendors: vendors.length,
        writebacks: writebacks.filter((row) => ['sent', 'succeeded'].includes(row.status)).length,
        sms_messages: messages.filter((row) => row.channel === 'sms').length,
        whatsapp_messages: messages.filter((row) => row.channel === 'whatsapp').length,
      },
    };
  },
});

