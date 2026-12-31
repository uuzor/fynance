export type CaptureIntent =
  | 'receipt'
  | 'job_update'
  | 'question'
  | 'confirmation'
  | 'other';

export interface CaptureLineItem {
  description: string;
  quantity: number | null;
  amountCents: number;
}

export interface CaptureFacts {
  intent: CaptureIntent;
  amountCents: number | null;
  vendorName: string | null;
  incurredOn: string | null;
  currency: string;
  description: string | null;
  lineItems: CaptureLineItem[];
  jobHint: string | null;
  confidence: number;
  model: string;
  sourceText?: string;
}

export interface AiJobCandidate {
  jobId: string;
  title: string;
  jobNumber: string | null;
  reference: string | null;
  customerName: string | null;
  city: string | null;
  status: string;
  scheduledDate: string | null;
  lastVisitDate: string | null;
  estimateLines: string[];
  rulesScore: number;
  signals: Record<string, number>;
}

export interface AiJobMatch {
  jobId: string;
  confidence: number;
  reason: string;
  evidence: string[];
}

export type AiContentPart =
  | { type: 'text'; text: string }
  | {
      type: 'image_url';
      image_url: { url: string; detail?: 'low' | 'high' };
    };

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | AiContentPart[];
}

export interface AiJsonRequest {
  model?: string;
  messages: AiMessage[];
  schema: Record<string, unknown>;
  schemaName: string;
  maxTokens?: number;
  temperature?: number;
}

export interface AiJsonResult {
  data: unknown;
  model: string;
}

export interface AiClient {
  readonly configured: boolean;
  readonly model: string;
  readonly visionModel: string;
  completeJson(input: AiJsonRequest): Promise<AiJsonResult>;
}

export const AI_CLIENT = Symbol('AI_CLIENT');
