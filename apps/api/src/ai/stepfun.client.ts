import { Injectable, Logger } from '@nestjs/common';
import { numberEnv, optionalEnv } from '../config/env.js';
import type {
  AiClient,
  AiJsonRequest,
  AiJsonResult,
} from './ai.types.js';

interface ChatCompletionResponse {
  model?: string;
  choices?: {
    finish_reason?: string;
    message?: { content?: string | null };
  }[];
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

const DEFAULT_BASE_URL = 'https://api.stepfun.ai/v1';
const DEFAULT_MODEL = 'step-3.7-flash';
const DEFAULT_TIMEOUT_MS = 30_000;

@Injectable()
export class StepFunClient implements AiClient {
  private readonly logger = new Logger(StepFunClient.name);
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  readonly model: string;
  readonly visionModel: string;
  private readonly timeoutMs: number;
  private readonly reasoningEffort: string | undefined;

  constructor() {
    this.apiKey = optionalEnv('STEPFUN_API_KEY') ?? optionalEnv('AI_API_KEY');
    this.baseUrl = (
      optionalEnv('STEPFUN_BASE_URL') ??
      optionalEnv('AI_BASE_URL') ??
      DEFAULT_BASE_URL
    ).replace(/\/$/, '');
    this.model =
      optionalEnv('STEPFUN_MODEL') ??
      optionalEnv('AI_TEXT_MODEL') ??
      DEFAULT_MODEL;
    this.visionModel =
      optionalEnv('STEPFUN_VISION_MODEL') ??
      optionalEnv('AI_VISION_MODEL') ??
      this.model;
    this.timeoutMs = numberEnv('AI_TIMEOUT_MS', DEFAULT_TIMEOUT_MS);
    this.reasoningEffort =
      optionalEnv('STEPFUN_REASONING_EFFORT') ??
      optionalEnv('AI_REASONING_EFFORT');
    if (!this.configured) {
      this.logger.warn('STEPFUN_API_KEY is not set; AI capture is disabled');
    }
  }

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  async completeJson(input: AiJsonRequest): Promise<AiJsonResult> {
    if (!this.apiKey) throw new AiProviderError('STEPFUN_API_KEY is not set');

    const body: Record<string, unknown> = {
      model: input.model ?? this.model,
      messages: input.messages,
      stream: false,
      temperature: input.temperature ?? 0,
      max_tokens: input.maxTokens ?? 2048,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: input.schemaName,
          strict: true,
          schema: input.schema,
        },
      },
    };
    if (this.reasoningEffort) body.reasoning_effort = this.reasoningEffort;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new AiProviderError(
        `StepFun request failed: ${(error as Error).message}`,
      );
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new AiProviderError(
        `StepFun returned ${response.status}${detail ? `: ${detail}` : ''}`,
        response.status,
      );
    }

    const payload = (await response.json().catch(() => null)) as
      | ChatCompletionResponse
      | null;
    const choice = payload?.choices?.[0];
    if (choice?.finish_reason === 'length') {
      throw new AiProviderError('StepFun response was truncated');
    }
    const content = choice?.message?.content;
    if (!content) {
      throw new AiProviderError('StepFun returned no content');
    }

    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch {
      throw new AiProviderError('StepFun returned invalid JSON');
    }

    return { data, model: payload?.model ?? input.model ?? this.model };
  }
}
