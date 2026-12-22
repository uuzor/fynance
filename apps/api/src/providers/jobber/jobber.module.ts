import { Module } from '@nestjs/common';
import { ConnectionsModule } from '../../connections/connections.module.js';
import { JobberClient } from './jobber.client.js';
import { JobberController } from './jobber.controller.js';

@Module({
  imports: [ConnectionsModule],
  controllers: [JobberController],
  providers: [JobberClient],
  exports: [JobberClient],
})
export class JobberModule {}
