import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiProviderError, StepFunClient } from './stepfun.client.js';

function completion(content: string, finish = 'stop') {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      model: 'step-3.7-flash',
      choices: [{ finish_reason: finish, message: { content } }],
    }),
  };
}

describe('StepFunClient', () => {
  beforeEach(() => {
    vi.stubEnv('STEPFUN_API_KEY', 'test-key');
    vi.stubEnv('STEPFUN_BASE_URL', 'https://api.stepfun.ai/v1');
    vi.stubEnv('STEPFUN_MODEL', 'step-3.7-flash');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends a strict JSON schema request and parses the content', async () => {
    const fetchMock = vi.fn(async () => completion('{"amountCents":48000}'));
    vi.stubGlobal('fetch', fetchMock);
    const client = new StepFunClient();

    const result = await client.completeJson({
      messages: [{ role: 'user', content: 'receipt' }],
      schema: { type: 'object' },
      schemaName: 'capture_facts',
      maxTokens: 200,
    });

    expect(result).toEqual({
      data: { amountCents: 48000 },
      model: 'step-3.7-flash',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.stepfun.ai/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe(
      'Bearer test-key',
    );
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'step-3.7-flash',
      stream: false,
      max_tokens: 200,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'capture_facts',
          strict: true,
          schema: { type: 'object' },
        },
      },
    });
  });

  it('rejects invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => completion('not json')));
    const client = new StepFunClient();

    await expect(
      client.completeJson({
        messages: [{ role: 'user', content: 'receipt' }],
        schema: { type: 'object' },
        schemaName: 'capture_facts',
      }),
    ).rejects.toThrow('invalid JSON');
  });

  it('rejects truncated output instead of parsing partial data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => completion('{"a":', 'length')));
    const client = new StepFunClient();

    await expect(
      client.completeJson({
        messages: [{ role: 'user', content: 'receipt' }],
        schema: { type: 'object' },
        schemaName: 'capture_facts',
      }),
    ).rejects.toBeInstanceOf(AiProviderError);
  });

  it('reports provider errors without exposing the key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => 'invalid api key',
      })),
    );
    const client = new StepFunClient();

    await expect(
      client.completeJson({
        messages: [{ role: 'user', content: 'receipt' }],
        schema: { type: 'object' },
        schemaName: 'capture_facts',
      }),
    ).rejects.toThrow('StepFun returned 401: invalid api key');
  });
});
