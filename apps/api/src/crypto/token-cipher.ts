import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { optionalEnv } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * OAuth tokens are stored as `bytea`. AES-256-GCM with a random IV per value;
 * the key lives in TOKEN_ENCRYPTION_KEY as base64 of 32 bytes.
 */
export class TokenCipher {
  constructor(
    private readonly key: Buffer,
    readonly keyVersion = VERSION,
  ) {
    if (key.length !== 32) {
      throw new Error('token encryption key must be 32 bytes');
    }
  }

  static fromEnv(): TokenCipher {
    const raw = optionalEnv('TOKEN_ENCRYPTION_KEY');
    if (!raw) {
      throw new Error('TOKEN_ENCRYPTION_KEY is not set');
    }
    return new TokenCipher(Buffer.from(raw, 'base64'));
  }

  encrypt(plaintext: string): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ciphertext]);
  }

  decrypt(payload: Buffer): string {
    const version = payload[0];
    if (version !== VERSION) {
      throw new Error(`unsupported token ciphertext version ${version}`);
    }
    const iv = payload.subarray(1, 1 + IV_BYTES);
    const tag = payload.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
    const ciphertext = payload.subarray(1 + IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }
}
