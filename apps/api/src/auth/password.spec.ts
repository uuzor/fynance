import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from './password.js';

describe('password hashing', () => {
  it('hashes with a random salt and verifies the original password', () => {
    const first = hashPassword('correct horse battery staple');
    const second = hashPassword('correct horse battery staple');
    expect(first).not.toBe(second);
    expect(first.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(verifyPassword('correct horse battery staple', first)).toBe(true);
    expect(verifyPassword('wrong password', first)).toBe(false);
  });

  it('rejects malformed or missing hashes without throwing', () => {
    expect(verifyPassword('demo1234', null)).toBe(false);
    expect(verifyPassword('demo1234', '')).toBe(false);
    expect(verifyPassword('demo1234', 'bcrypt$1$2$3')).toBe(false);
    expect(verifyPassword('demo1234', 'scrypt$not$numbers$here$salt$hash')).toBe(false);
    expect(verifyPassword('demo1234', 'scrypt$16384$8$1$!!!$!!!')).toBe(false);
  });

  it('ships a valid dummy hash for unknown-email timing', () => {
    expect(DUMMY_PASSWORD_HASH.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('definitely-not-the-password', DUMMY_PASSWORD_HASH)).toBe(false);
  });

  it('verifies both seeded demo account hashes with demo1234', () => {
    const seed = readFileSync(
      new URL('../../../../convex/seed.ts', import.meta.url),
      'utf8',
    );
    const hashes = seed.match(/scrypt\$[A-Za-z0-9_$-]+/g) ?? [];
    expect(hashes.length).toBeGreaterThanOrEqual(2);
    for (const hash of hashes) {
      expect(verifyPassword('demo1234', hash)).toBe(true);
      expect(verifyPassword('wrong-password', hash)).toBe(false);
    }
  });
});
