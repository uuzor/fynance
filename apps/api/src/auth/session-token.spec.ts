import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from './auth.service.js';
import { sessionTokenFromRequest } from './session-token.js';

describe('sessionTokenFromRequest', () => {
  it('prefers an Authorization bearer token', () => {
    expect(
      sessionTokenFromRequest({
        headers: {
          authorization: 'Bearer bearer-token',
          cookie: `${SESSION_COOKIE}=cookie-token`,
        },
      }),
    ).toBe('bearer-token');
  });

  it('reads and decodes the session cookie', () => {
    expect(
      sessionTokenFromRequest({
        headers: {
          cookie: `theme=dark; ${SESSION_COOKIE}=abc%2D123; other=1`,
        },
      }),
    ).toBe('abc-123');
  });

  it('returns null when no token is present', () => {
    expect(sessionTokenFromRequest({ headers: {} })).toBeNull();
    expect(sessionTokenFromRequest({ headers: { cookie: 'theme=dark' } })).toBeNull();
  });
});
