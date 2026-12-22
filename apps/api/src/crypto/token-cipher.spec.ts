import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TokenCipher } from './token-cipher.js';

describe('TokenCipher', () => {
  const cipher = new TokenCipher(randomBytes(32));

  it('round trips a token', () => {
    const encrypted = cipher.encrypt('access-token-value');
    expect(encrypted.includes(Buffer.from('access-token-value'))).toBe(false);
    expect(cipher.decrypt(encrypted)).toBe('access-token-value');
  });

  it('uses a fresh IV each time', () => {
    expect(cipher.encrypt('same').equals(cipher.encrypt('same'))).toBe(false);
  });

  it('rejects a tampered payload', () => {
    const encrypted = cipher.encrypt('access-token-value');
    encrypted[encrypted.length - 1] ^= 0xff;
    expect(() => cipher.decrypt(encrypted)).toThrow();
  });

  it('rejects a different key', () => {
    const other = new TokenCipher(randomBytes(32));
    expect(() => other.decrypt(cipher.encrypt('secret'))).toThrow();
  });

  it('rejects an unsupported version byte', () => {
    const encrypted = cipher.encrypt('secret');
    encrypted[0] = 9;
    expect(() => cipher.decrypt(encrypted)).toThrow(/version/);
  });

  it('requires a 32 byte key', () => {
    expect(() => new TokenCipher(randomBytes(16))).toThrow(/32 bytes/);
  });
});
