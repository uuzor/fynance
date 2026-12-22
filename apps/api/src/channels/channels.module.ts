import { Module } from '@nestjs/common';
import { NoopReceiptExtractor, RECEIPT_EXTRACTOR } from '../extraction/receipt-extractor.js';
import { DuplicatesService } from '../matching/duplicates.service.js';
import { MatchingService } from '../matching/matching.service.js';
import { AttachmentStore } from './attachment-store.js';
import { ChannelsController } from './channels.controller.js';
import { ChannelsService } from './channels.service.js';
import { TwilioSmsChannel } from './twilio-sms.channel.js';
import { WhatsAppChannel } from './whatsapp.channel.js';

@Module({
  controllers: [ChannelsController],
  providers: [
    TwilioSmsChannel,
    WhatsAppChannel,
    AttachmentStore,
    ChannelsService,
    MatchingService,
    DuplicatesService,
    // Swap for an OCR or vision extractor once one is chosen.
    { provide: RECEIPT_EXTRACTOR, useClass: NoopReceiptExtractor },
  ],
  exports: [ChannelsService],
})
export class ChannelsModule {}
