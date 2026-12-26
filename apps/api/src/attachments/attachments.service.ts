import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { Injectable, NotFoundException } from '@nestjs/common';
import { optionalEnv } from '../config/env.js';
import { DbService } from '../db/db.service.js';

export interface AttachmentFile {
  path: string;
  contentType: string;
  size: number;
}

interface AttachmentRow {
  storage_key: string;
  content_type: string;
  size_bytes: number;
}

@Injectable()
export class AttachmentsService {
  constructor(private readonly db: DbService) {}

  private get directory(): string {
    return resolve(optionalEnv('ATTACHMENT_DIR') ?? '.data/attachments');
  }

  async open(orgId: string, attachmentId: string): Promise<AttachmentFile> {
    const row = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<AttachmentRow>(
        `select storage_key, content_type, size_bytes from attachment where id = $1`,
        [attachmentId],
      );
      return result.rows[0] ?? null;
    });
    if (!row) throw new NotFoundException('attachment not found');

    const [scheme, ...rest] = row.storage_key.split(':');
    const key = rest.join(':');
    if (scheme !== 'local' || !key || basename(key) !== key) {
      throw new NotFoundException('attachment storage is not readable');
    }

    const filePath = resolve(this.directory, key);
    if (filePath !== resolve(this.directory, basename(key))) {
      throw new NotFoundException('attachment path is invalid');
    }

    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new Error('not a file');
      return { path: filePath, contentType: row.content_type, size: info.size };
    } catch {
      throw new NotFoundException('attachment file is missing');
    }
  }

  stream(file: AttachmentFile) {
    return createReadStream(file.path);
  }
}
