import { compareProposedJobs, nextCostStatus } from './matching.service.js';

describe('nextCostStatus', () => {
  it('proposes a confident record when auto-propose is enabled', () => {
    expect(nextCostStatus(0.92, 0.55, true)).toBe('proposed');
    expect(nextCostStatus(0.54, 0.55, true)).toBe('unmatched');
  });

  it('keeps every record unmatched when auto-propose is disabled', () => {
    expect(nextCostStatus(0.99, 0.55, false)).toBe('unmatched');
  });

  it('handles a record with no candidates', () => {
    expect(nextCostStatus(undefined, 0.55, true)).toBe('unmatched');
    expect(nextCostStatus(null, 0.55, true)).toBe('unmatched');
  });
});

describe('compareProposedJobs', () => {
  it('breaks an equal score by job id so ranking is stable', () => {
    const ranked = [
      { jobId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', score: 0.8 },
      { jobId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', score: 0.8 },
      { jobId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', score: 0.9 },
    ].sort(compareProposedJobs);

    expect(ranked.map((candidate) => candidate.jobId)).toEqual([
      'cccccccc-cccc-cccc-cccc-cccccccccccc',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    ]);
  });
});
