import type { Request } from 'express';
import { SESSION_COOKIE } from './auth.service.js';

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw;
    }
  }
  return cookies;
}

/** Session token from an Authorization bearer header or the HttpOnly cookie. */
export function sessionTokenFromRequest(
  request: Pick<Request, 'headers'>,
): string | null {
  const authorization = request.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]) return match[1].trim();
  }
  const cookieHeader = request.headers.cookie;
  const cookies = parseCookies(
    Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader,
  );
  return cookies[SESSION_COOKIE] || null;
}
