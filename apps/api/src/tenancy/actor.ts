import { getRequestContext } from '../observability/request-context.js';

/**
 * Attribute office actions to the signed-in session when one is present.
 * Internal jobs (webhooks, workers) have no request context; Convex falls back
 * to the org's most senior member so audit rows still have an actor.
 */
export function requestActorId(orgId: string): string | null {
  const context = getRequestContext();
  if (context?.userId && context.orgId === orgId) return context.userId;
  return null;
}
