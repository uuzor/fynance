import { Global, Module } from '@nestjs/common';
import { ConvexService } from './convex.service.js';

@Global()
@Module({
  providers: [ConvexService],
  exports: [ConvexService],
})
export class DbModule {}
