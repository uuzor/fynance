import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { ThreadsController } from './threads.controller.js';
import { ThreadsService } from './threads.service.js';
@Module({
  imports: [ChannelsModule],
  controllers: [ThreadsController],
  providers: [ThreadsService],
})
export class ThreadsModule {}
