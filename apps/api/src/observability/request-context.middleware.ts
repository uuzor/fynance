import { Injectable, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ObservabilityService } from './observability.service.js';
import { runWithRequestContext, type RequestContext } from './request-context.js';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function requestPathLabel(request: Request): string {
  const routePath =
    typeof request.route?.path === 'string' ? request.route.path : undefined;
  if (routePath) return `${request.baseUrl ?? ''}${routePath}`;
  return (request.path ?? '/').replace(UUID, ':id');
}

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  constructor(private readonly observability: ObservabilityService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const incoming = request.headers['x-request-id'];
    const supplied = Array.isArray(incoming) ? incoming[0] : incoming;
    const requestId =
      typeof supplied === 'string' && supplied.trim().length > 0 && supplied.length <= 128
        ? supplied.trim()
        : randomUUID();
    request.headers['x-request-id'] = requestId;
    response.setHeader('x-request-id', requestId);

    const context: RequestContext = { requestId };
    const started = highResolutionNow();

    response.on('finish', () => {
      const durationMs = highResolutionNow() - started;
      const method = request.method;
      const route = requestPathLabel(request);
      const status = String(response.statusCode);
      this.observability.increment('http_requests_total', { method, route, status });
      this.observability.observe('http_request_duration_ms', { method, route }, durationMs);
      const level = response.statusCode >= 500 ? 'error' : response.statusCode >= 400 ? 'warn' : 'info';
      const line = JSON.stringify({
        level,
        msg: 'http_request',
        request_id: requestId,
        method,
        path: request.originalUrl,
        route,
        status: response.statusCode,
        duration_ms: Math.round(durationMs * 100) / 100,
        org_id: context.orgId ?? null,
        user_id: context.userId ?? null,
      });
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    });

    runWithRequestContext(context, () => next());
  }
}

function highResolutionNow(): number {
  return Number(process.hrtime.bigint()) / 1_000_000;
}
