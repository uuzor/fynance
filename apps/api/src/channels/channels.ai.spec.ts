import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelsService } from './channels.service.js';

const facts = {
  intent: 'receipt' as const,
  amountCents: 48000,
  vendorName: 'Home Depot',
  incurredOn: null,
  currency: 'USD',
  description: 'Deck materials',
  lineItems: [],
  jobHint: 'Johnson backyard',
  confidence: 0.9,
  model: 'step-3.7-flash',
  sourceText: '480 home depot for Johnson backyard',
};

function setup() {
  const reply = vi.fn(async () => undefined);
  const convex = {
    query: vi.fn(async (path: string) => {
      if (path === 'channels:resolveWorkerByPhone') {
        return { id: 'worker-1', org_id: 'org-1', display_name: 'Dana Ruiz' };
      }
      if (path === 'channels:pendingFor') return null;
      if (path === 'channels:loadCost') {
        return {
          id: 'cost-1',
          amount_cents: '48000',
          currency: 'USD',
          vendor_name_raw: 'Home Depot',
          description: 'Deck materials',
          incurred_on: '2026-12-24',
          raw: facts,
        };
      }
      return null;
    }),
    mutation: vi.fn(async (path: string) => {
      if (path === 'channels:recordInbound') return true;
      if (path === 'channels:createCostRecord') return 'cost-1';
      return undefined;
    }),
  };
  const matching = {
    candidatesForAi: vi.fn(async () => [
      {
        jobId: 'job-johnson',
        title: 'Johnson backyard deck',
        jobNumber: '1042',
        reference: null,
        customerName: 'Johnson',
        city: 'Maple St',
        status: 'in_progress',
        scheduledDate: '2026-12-24',
        lastVisitDate: '2026-12-24',
        estimateLines: ['deck boards'],
        rulesScore: 0.62,
        signals: {},
      },
    ]),
    saveAiCandidates: vi.fn(async () => [
      {
        jobId: 'job-johnson',
        title: 'Johnson backyard deck',
        score: 0.9,
        signals: { confidence: 0.9 },
      },
    ]),
    propose: vi.fn(async () => []),
  };
  const interpreter = {
    configured: true,
    interpret: vi.fn(async () => facts),
  };
  const classifier = {
    configured: true,
    classify: vi.fn(async () => ({
      matches: [
        {
          jobId: 'job-johnson',
          confidence: 0.9,
          reason: 'Johnson hint',
          evidence: ['Johnson backyard'],
        },
      ],
      model: 'step-3.7-flash',
    })),
  };
  const service = new ChannelsService(
    convex as never,
    { configured: true, reply } as never,
    { reply } as never,
    matching as never,
    { detect: vi.fn(async () => undefined) } as never,
    {} as never,
    {} as never,
    { evaluate: vi.fn(async () => undefined) } as never,
    interpreter as never,
    classifier as never,
  );
  return { service, convex, matching, interpreter, classifier, reply };
}

describe('ChannelsService AI classification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies a text receipt with the model and persists the model version', async () => {
    const { service, convex, matching, interpreter, classifier, reply } = setup();

    await service.handleInbound({
      channel: 'whatsapp',
      externalId: 'wamid-ai-1',
      from: '+15125550100',
      to: 'phone-number-id',
      body: '480 home depot for Johnson backyard',
      media: [],
      raw: {},
    });

    expect(interpreter.interpret).toHaveBeenCalledWith({
      text: '480 home depot for Johnson backyard',
    });
    expect(classifier.classify).toHaveBeenCalledOnce();
    expect(matching.propose).not.toHaveBeenCalled();
    expect(matching.saveAiCandidates).toHaveBeenCalledWith(
      'org-1',
      'cost-1',
      'llm:step-3.7-flash',
      expect.any(Array),
    );
    expect(convex.mutation).toHaveBeenCalledWith(
      'channels:savePending',
      expect.objectContaining({ modelVersion: 'llm:step-3.7-flash' }),
    );
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('Johnson backyard deck'),
      }),
    );
  });
});
