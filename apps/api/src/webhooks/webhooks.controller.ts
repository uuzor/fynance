import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { WebhooksService } from './webhooks.service.js';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post('jobber')
  @HttpCode(202)
  jobber(@Req() request: RawBodyRequest<Request>) {
    const raw = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}));
    return this.webhooks.receiveJobber(raw, request.header('x-jobber-hmac-sha256'));
  }
}
