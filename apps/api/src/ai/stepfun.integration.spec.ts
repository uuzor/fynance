import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AiJobCandidate, CaptureFacts } from './ai.types.js';
import { CaptureInterpreter } from './capture-interpreter.js';
import { JobClassifier } from './job-classifier.js';
import { StepFunClient } from './stepfun.client.js';

if (process.env.STEPFUN_LIVE_TESTS === '1' && !process.env.STEPFUN_API_KEY) {
  try {
    process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
  } catch {
    // The test skips below when no key is available.
  }
}

const live = process.env.STEPFUN_LIVE_TESTS === '1';
const hasKey = Boolean(process.env.STEPFUN_API_KEY);
const baseUrl = (process.env.STEPFUN_BASE_URL ?? 'https://api.stepfun.ai/v1').replace(
  /\/$/,
  '',
);
const textModel = process.env.STEPFUN_MODEL ?? 'step-3.7-flash';

function fixture(name: string): Buffer {
  return readFileSync(
    fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)),
  );
}

describe.skipIf(!live || !hasKey)('StepFun live integration', () => {
  it('speaks the OpenAI-compatible strict JSON-schema protocol', async () => {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${process.env.STEPFUN_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: textModel,
        stream: false,
        temperature: 0,
        max_tokens: 512,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'live_protocol_probe',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['ok', 'amountCents'],
              properties: {
                ok: { type: 'boolean' },
                amountCents: { type: 'integer' },
              },
            },
          },
        },
        messages: [
          {
            role: 'system',
            content: 'Return only the JSON object required by the schema.',
          },
          {
            role: 'user',
            content: 'Return ok=true and amountCents=12345.',
          },
        ],
      }),
    });

    const raw = await response.text();
    expect(response.status, raw).toBe(200);
    expect(response.headers.get('content-type') ?? '').toContain(
      'application/json',
    );

    const payload = JSON.parse(raw) as {
      model?: string;
      choices?: {
        finish_reason?: string;
        message?: { content?: string | null };
      }[];
    };
    expect(payload.model).toContain('step');
    expect(payload.choices?.[0]?.finish_reason).not.toBe('length');
    const content = payload.choices?.[0]?.message?.content;
    expect(typeof content).toBe('string');
    const data = JSON.parse(content as string) as Record<string, unknown>;
    expect(data.ok).toBe(true);
    expect(data.amountCents).toBe(12345);
  });

  it('extracts receipt facts from live text', async () => {
    const interpreter = new CaptureInterpreter(new StepFunClient());
    const facts = await interpreter.interpret({
      text: 'Home Depot receipt total $480.00 on 2026-12-24 for Johnson backyard deck. Paid by card.',
    });

    expect(facts).not.toBeNull();
    expect(facts?.intent).toBe('receipt');
    expect(facts?.amountCents).toBe(48000);
    expect(facts?.vendorName?.toLowerCase()).toContain('home depot');
    expect(facts?.incurredOn).toBe('2026-12-24');
    expect(facts?.jobHint?.toLowerCase()).toContain('johnson');
  });

  it('extracts a real receipt image through the vision model', async () => {
    const interpreter = new CaptureInterpreter(new StepFunClient());
    const facts = await interpreter.interpret({
      text: 'Ace Hardware receipt for the Miller sprinkler repair',
      bytes: fixture('ace-hardware-receipt.jpg'),
      contentType: 'image/jpeg',
    });

    expect(facts).not.toBeNull();
    expect(facts?.amountCents).toBe(9525);
    expect(facts?.vendorName?.toLowerCase()).toContain('ace');
    expect(facts?.incurredOn).toBe('2023-12-17');
    expect(facts?.lineItems.length).toBeGreaterThan(0);
  });

  it('classifies against only the supplied live candidates', async () => {
    const facts: CaptureFacts = {
      intent: 'receipt',
      amountCents: 9525,
      vendorName: 'Ace Hardware',
      incurredOn: '2023-12-17',
      currency: 'USD',
      description: 'Sprinkler repair parts',
      lineItems: [],
      jobHint: 'Miller sprinkler repair',
      confidence: 0.95,
      model: 'live-test',
      sourceText: 'Ace Hardware receipt for the Miller sprinkler repair',
    };
    const candidates: AiJobCandidate[] = [
      {
        jobId: 'job-miller',
        title: 'Miller sprinkler repair',
        jobNumber: '1042',
        reference: 'MIL-1042',
        customerName: 'Pat Miller',
        city: 'Austin',
        status: 'in_progress',
        scheduledDate: '2023-12-15',
        lastVisitDate: '2023-12-17',
        estimateLines: [
          '1/2IN PVC 90 ELBOW',
          '3/4IN BALL VALVE',
          'ROTOR SPRINKLER HEAD',
        ],
        rulesScore: 0.92,
        signals: { date: 1, amount: 0.8 },
      },
      {
        jobId: 'job-smith',
        title: 'Smith bathroom remodel',
        jobNumber: '1050',
        reference: 'SMI-1050',
        customerName: 'Alex Smith',
        city: 'Dallas',
        status: 'scheduled',
        scheduledDate: '2024-01-08',
        lastVisitDate: null,
        estimateLines: ['Tile', 'Vanity'],
        rulesScore: 0.31,
        signals: { date: 0, amount: 0.1 },
      },
    ];

    const classifier = new JobClassifier(new StepFunClient());
    const result = await classifier.classify({
      facts,
      candidates,
      workerName: 'Ray',
      orgName: 'G&M Outdoor',
    });

    expect(result).not.toBeNull();
    expect(result?.matches.length).toBeGreaterThan(0);
    expect(result?.matches[0]?.jobId).toBe('job-miller');
    expect(result?.matches[0]?.confidence).toBeGreaterThan(0);
    expect(result?.matches[0]?.evidence.length).toBeGreaterThan(0);
  });
});
