import { describe, expect, it, vi } from 'vitest';
import type { AiJsonRequest } from './ai.types.js';
import { CaptureInterpreter, parseCaptureFacts } from './capture-interpreter.js';

const base = {
  intent: 'receipt',
  amountCents: 48000,
  vendorName: 'Home Depot',
  incurredOn: '2026-12-24',
  currency: 'USD',
  description: 'Deck screws and anchors',
  lineItems: [
    { description: 'Deck screws', quantity: 2, amountCents: 24000 },
  ],
  jobHint: 'Johnson backyard',
  confidence: 0.9,
};

describe('parseCaptureFacts', () => {
  it('keeps integer cents and a valid ISO date', () => {
    const facts = parseCaptureFacts(base, 'step-3.7-flash', 'receipt text');

    expect(facts).toMatchObject({
      intent: 'receipt',
      amountCents: 48000,
      vendorName: 'Home Depot',
      incurredOn: '2026-12-24',
      jobHint: 'Johnson backyard',
      model: 'step-3.7-flash',
      sourceText: 'receipt text',
    });
    expect(facts?.lineItems).toHaveLength(1);
  });

  it('does not invent a total when the model returns null', () => {
    const facts = parseCaptureFacts({ ...base, amountCents: null }, 'model');
    expect(facts?.amountCents).toBeNull();
  });

  it('drops an invalid date and malformed line items', () => {
    const facts = parseCaptureFacts(
      {
        ...base,
        incurredOn: '24/12/2026',
        lineItems: [
          { description: '', quantity: 1, amountCents: 100 },
          { description: 'Tape', quantity: 'one', amountCents: 500 },
          { description: 'Glue', amountCents: -1 },
        ],
      },
      'model',
    );

    expect(facts?.incurredOn).toBeNull();
    expect(facts?.lineItems).toEqual([
      { description: 'Tape', quantity: null, amountCents: 500 },
    ]);
  });

  it('defaults unknown intents and currencies safely', () => {
    const facts = parseCaptureFacts(
      { ...base, intent: 'refund', currency: 'usd' },
      'model',
    );
    expect(facts?.intent).toBe('other');
    expect(facts?.currency).toBe('USD');
  });

  it('rejects non-object output', () => {
    expect(parseCaptureFacts([], 'model')).toBeNull();
    expect(parseCaptureFacts(null, 'model')).toBeNull();
  });
});


describe('CaptureInterpreter', () => {
  it('sends an image as a base64 data URL to the vision model', async () => {
    const completeJson = vi.fn(async (_input: AiJsonRequest) => ({
      data: base,
      model: 'vision-model',
    }));
    const interpreter = new CaptureInterpreter({
      configured: true,
      model: 'text-model',
      visionModel: 'vision-model',
      completeJson,
    });

    const facts = await interpreter.interpret({
      text: 'Home Depot receipt',
      bytes: Buffer.from('image-bytes'),
      contentType: 'image/jpeg',
    });

    expect(facts?.amountCents).toBe(48000);
    expect(completeJson).toHaveBeenCalledOnce();
    const request = completeJson.mock.calls[0][0];
    expect(request).toMatchObject({ model: 'vision-model' });
    const content = request.messages[1].content as {
      type: string;
      image_url?: { url: string; detail?: string };
    }[];
    expect(content[1].image_url?.url).toMatch(
      /^data:image\/jpeg;base64,/,
    );
    expect(content[1].image_url?.detail).toBe('high');
  });
});
