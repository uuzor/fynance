import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { WorkersController } from './workers.controller.js';
import { WorkersService } from './workers.service.js';

@Module({
  imports: [ChannelsModule],
  controllers: [WorkersController],
  providers: [WorkersService],
})
export class WorkersModule {}
