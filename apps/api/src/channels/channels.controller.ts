import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ChannelsService } from './channels.service.js';
import { TwilioSmsChannel } from './twilio-sms.channel.js';
import { WhatsAppChannel } from './whatsapp.channel.js';

function headerMap(req: Request): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    headers[key] = Array.isArray(value) ? value[0] : value;
  }
  return headers;
}

/**
 * Provider webhooks. Signature verification happens before parsing, and the
 * handlers are unauthenticated by design: the signature is the authentication.
 */
@Controller('webhooks')
export class ChannelsController {
  private readonly logger = new Logger(ChannelsController.name);

  constructor(
    private readonly channels: ChannelsService,
    private readonly twilio: TwilioSmsChannel,
    private readonly whatsapp: WhatsAppChannel,
  ) {}

  @Post('twilio/sms')
  @HttpCode(204)
  async twilioSms(@Req() req: RawBodyRequest<Request>): Promise<void> {
    if (!this.twilio.configured) {
      throw new ServiceUnavailableException('SMS capture is not configured');
    }

    const params = (req.body ?? {}) as Record<string, string>;
    const valid = this.twilio.verifyWebhook({
      headers: headerMap(req),
      url: this.publicUrl(req),
      rawBody: req.rawBody?.toString('utf8') ?? '',
      params,
    });
    if (!valid) {
      this.logger.warn('rejected Twilio webhook with an invalid signature');
      throw new UnauthorizedException();
    }

    this.process(this.twilio.parseWebhook({ rawBody: '', params }));
  }

  @Get('whatsapp')
  whatsappVerify(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') token: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() res: Response,
  ): void {
    const answer = this.whatsapp.verifyChallenge(mode, token, challenge);
    if (answer === null) throw new ForbiddenException();
    res.type('text/plain').send(answer);
  }

  @Post('whatsapp')
  @HttpCode(200)
  async whatsappInbound(@Req() req: RawBodyRequest<Request>): Promise<void> {
    if (!this.whatsapp.configured) {
      throw new ServiceUnavailableException('WhatsApp capture is not configured');
    }

    const rawBody = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    const valid = this.whatsapp.verifyWebhook({
      headers: headerMap(req),
      url: this.publicUrl(req),
      rawBody,
      params: {},
    });
    if (!valid) {
      this.logger.warn('rejected WhatsApp webhook with an invalid signature');
      throw new UnauthorizedException();
    }

    this.process(this.whatsapp.parseWebhook({ rawBody, params: {} }));
  }

  /**
   * Provider webhooks must return quickly; vision and classification calls run
   * after the response. Inbound dedupe makes a provider retry harmless.
   */
  private process(messages: ReturnType<TwilioSmsChannel['parseWebhook']>): void {
    for (const message of messages) {
      void this.channels.handleInbound(message).catch((error) => {
        this.logger.error(`inbound ${message.channel} processing failed: ${(error as Error).message}`);
      });
    }
  }

  /** Twilio signs the URL it called, so behind a proxy the public base must be configured. */
  private publicUrl(req: Request): string {
    const base = process.env.TWILIO_PUBLIC_URL;
    if (base) return `${base.replace(/\/$/, '')}${req.originalUrl}`;

    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol);
    const host = String(req.headers['x-forwarded-host'] ?? req.get('host') ?? 'localhost');
    return `${proto}://${host}${req.originalUrl}`;
  }
}
