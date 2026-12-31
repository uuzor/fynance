import { Module } from '@nestjs/common';
import { AI_CLIENT } from './ai.types.js';
import { CaptureInterpreter } from './capture-interpreter.js';
import { JobClassifier } from './job-classifier.js';
import { StepFunClient } from './stepfun.client.js';

@Module({
  providers: [
    { provide: AI_CLIENT, useClass: StepFunClient },
    CaptureInterpreter,
    JobClassifier,
  ],
  exports: [AI_CLIENT, CaptureInterpreter, JobClassifier],
})
export class AiModule {}
