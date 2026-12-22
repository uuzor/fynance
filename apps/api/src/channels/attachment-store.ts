import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';

export interface StoredAttachment {
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
}

/**
 * Local filesystem store for captured media. The production adapter writes to
 * S3 with a private bucket and short-lived signed URLs; the interface stays the
 * same, only `storageKey` changes shape.
 */
@Injectable()
export class AttachmentStore {
  private readonly directory = process.env.ATTACHMENT_DIR ?? '.data/attachments';

  async put(bytes: Buffer, contentType: string): Promise<StoredAttachment> {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, sha256), bytes);
    return {
      storageKey: `local:${sha256}`,
      sha256,
      sizeBytes: bytes.length,
      contentType,
    };
  }
}
