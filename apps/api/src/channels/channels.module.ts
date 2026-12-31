import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import {
  NoopReceiptExtractor,
  RECEIPT_EXTRACTOR,
} from '../extraction/receipt-extractor.js';
import { MatchingModule } from '../matching/matching.module.js';
import { AttachmentStore } from './attachment-store.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';
import { TwilioSmsChannel } from './twilio-sms.channel.js';
import { WhatsAppChannel } from './whatsapp.channel.js';

@Module({
  imports: [AiModule, MatchingModule, AlertsModule],
  controllers: [ChannelsController],
  providers: [
    TwilioSmsChannel,
    WhatsAppChannel,
    AttachmentStore,
    ChannelsService,
    // Swap for an OCR or vision extractor once one is chosen.
    { provide: RECEIPT_EXTRACTOR, useClass: NoopReceiptExtractor },
  ],
  exports: [ChannelsService, AttachmentStore],
})
export class ChannelsModule {}
