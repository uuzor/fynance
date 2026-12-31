import { Global, Module } from '@nestjs/common';
import { ConvexService } from './convex.service.js';
import { DbService } from './db.service.js';

@Global()
@Module({
  providers: [ConvexService, DbService],
  exports: [ConvexService, DbService],
})
export class DbModule {}
