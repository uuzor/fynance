import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { ConvexService } from '../db/convex.service.js';

export interface ThreadCostDto {
  costRecordId: string;
  amountCents: number;
  vendor: string | null;
  incurredOn: string;
  status: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  attachmentId: string | null;
}

export interface ThreadMessageDto {
  id: string;
  from: 'worker' | 'office';
  at: string;
  text: string | null;
  media: { url: string; contentType: string }[];
  cost: ThreadCostDto | null;
}

export interface ThreadDto {
  id: string;
  workerId: string | null;
  name: string;
  sub: string;
  channel: 'sms' | 'whatsapp' | 'unknown';
  nextChannel: 'sms' | 'whatsapp';
  status: 'done' | 'waiting' | 'needs_reply' | 'quarantine';
  lastAt: string;
  preview: string;
  amountCents: number | null;
  jobLabel: string | null;
  whatsappWindowOpen: boolean;
  whatsappWindowExpiresAt: string | null;
  windowNote: string;
  messages: ThreadMessageDto[];
}

export interface ThreadSendResult {
  id: string;
  workerId: string;
  channel: 'sms' | 'whatsapp';
  requestedChannel: 'sms' | 'whatsapp';
  fallbackReason:
    'whatsapp_window_closed' | 'whatsapp_disabled' | 'sms_disabled' | null;
  whatsappWindowOpen: boolean;
  whatsappWindowExpiresAt: string | null;
  delivery: 'sent' | 'logged' | 'failed';
  body: string;
  at: string;
  error: string | null;
}

@Injectable()
export class ThreadsService {
  constructor(
    private readonly convex: ConvexService,
    private readonly channels: ChannelsService,
  ) {}

  async list(orgId: string): Promise<ThreadDto[]> {
    const threads = await this.load(orgId);
    return threads;
  }

  async get(orgId: string, threadId: string): Promise<ThreadDto> {
    const threads = await this.load(orgId);
    const found = threads.find((thread) => thread.id === threadId);
    if (!found) throw new NotFoundException('thread not found');
    return found;
  }

  async send(
    orgId: string,
    threadId: string,
    body: unknown,
  ): Promise<ThreadSendResult> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const input = body as { text?: unknown; template?: unknown };
    if (typeof input.text !== 'string' || !input.text.trim()) {
      throw new BadRequestException('text: is required');
    }
    if (input.template !== undefined && typeof input.template !== 'string') {
      throw new BadRequestException('template: must be text');
    }

    const threads = await this.load(orgId);
    const thread = threads.find((row) => row.id === threadId);
    if (!thread) throw new NotFoundException('thread not found');
    if (!thread.workerId) {
      throw new BadRequestException('unknown senders cannot receive a reply');
    }
    if (thread.channel !== 'sms' && thread.channel !== 'whatsapp') {
      throw new BadRequestException('thread has no usable channel');
    }

    return this.channels.sendToWorker(orgId, thread.workerId, input.text, {
      template: input.template ?? null,
    });
  }

  private async load(orgId: string): Promise<ThreadDto[]> {
    return await this.convex.query<ThreadDto[]>('threads:list', { orgId });
  }
}
