import { AsyncLocalStorage } from 'node:async_hooks';

export type MemberRole = 'owner' | 'office' | 'bookkeeper' | 'technician';

export interface RequestContext {
  requestId: string;
  orgId?: string;
  userId?: string;
  role?: MemberRole;
  sessionId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}
