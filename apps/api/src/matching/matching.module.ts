import { Module } from '@nestjs/common';
import { CostIngestService } from './ingest.service.js';
import { DuplicatesService } from './duplicates.service.js';
import { MatchingService } from './matching.service.js';

@Module({
  providers: [MatchingService, DuplicatesService, CostIngestService],
  exports: [MatchingService, DuplicatesService, CostIngestService],
})
export class MatchingModule {}
