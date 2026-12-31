/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accounting from "../accounting.js";
import type * as alerts from "../alerts.js";
import type * as attachments from "../attachments.js";
import type * as auth from "../auth.js";
import type * as authTokens from "../authTokens.js";
import type * as billing from "../billing.js";
import type * as changeOrders from "../changeOrders.js";
import type * as channels from "../channels.js";
import type * as closePeriods from "../closePeriods.js";
import type * as connections from "../connections.js";
import type * as costActions from "../costActions.js";
import type * as costs from "../costs.js";
import type * as exports from "../exports.js";
import type * as jobs from "../jobs.js";
import type * as leadAdmin from "../leadAdmin.js";
import type * as leads from "../leads.js";
import type * as lib from "../lib.js";
import type * as matching from "../matching.js";
import type * as notifications from "../notifications.js";
import type * as onboarding from "../onboarding.js";
import type * as privacy from "../privacy.js";
import type * as reconciliation from "../reconciliation.js";
import type * as seed from "../seed.js";
import type * as settings from "../settings.js";
import type * as sync from "../sync.js";
import type * as team from "../team.js";
import type * as threads from "../threads.js";
import type * as today from "../today.js";
import type * as webhooks from "../webhooks.js";
import type * as workerInvites from "../workerInvites.js";
import type * as workers from "../workers.js";
import type * as writeback from "../writeback.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accounting: typeof accounting;
  alerts: typeof alerts;
  attachments: typeof attachments;
  auth: typeof auth;
  authTokens: typeof authTokens;
  billing: typeof billing;
  changeOrders: typeof changeOrders;
  channels: typeof channels;
  closePeriods: typeof closePeriods;
  connections: typeof connections;
  costActions: typeof costActions;
  costs: typeof costs;
  exports: typeof exports;
  jobs: typeof jobs;
  leadAdmin: typeof leadAdmin;
  leads: typeof leads;
  lib: typeof lib;
  matching: typeof matching;
  notifications: typeof notifications;
  onboarding: typeof onboarding;
  privacy: typeof privacy;
  reconciliation: typeof reconciliation;
  seed: typeof seed;
  settings: typeof settings;
  sync: typeof sync;
  team: typeof team;
  threads: typeof threads;
  today: typeof today;
  webhooks: typeof webhooks;
  workerInvites: typeof workerInvites;
  workers: typeof workers;
  writeback: typeof writeback;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
