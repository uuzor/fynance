import { describe, expect, it } from 'vitest';
import { parseJobMatches } from './job-classifier.js';

const allowed = new Set(['job-johnson', 'job-smith']);

describe('parseJobMatches', () => {
  it('keeps only supplied job ids and sorts by confidence', () => {
    const matches = parseJobMatches(
      {
        matches: [
          { jobId: 'job-smith', confidence: 0.4, reason: 'nearby', evidence: [] },
          { jobId: 'job-johnson', confidence: 0.9, reason: 'hint', evidence: ['Johnson'] },
          { jobId: 'invented-job', confidence: 1, reason: 'hallucinated', evidence: [] },
        ],
      },
      allowed,
    );

    expect(matches?.map((match) => match.jobId)).toEqual([
      'job-johnson',
      'job-smith',
    ]);
  });

  it('deduplicates repeated jobs and clamps confidence', () => {
    const matches = parseJobMatches(
      {
        matches: [
          { jobId: 'job-johnson', confidence: 1.7, reason: 'first', evidence: [] },
          { jobId: 'job-johnson', confidence: 0.6, reason: 'second', evidence: [] },
        ],
      },
      allowed,
    );

    expect(matches).toHaveLength(1);
    expect(matches?.[0]).toMatchObject({
      jobId: 'job-johnson',
      confidence: 1,
      reason: 'first',
    });
  });

  it('accepts an explicit empty result', () => {
    expect(parseJobMatches({ matches: [] }, allowed)).toEqual([]);
  });

  it('rejects a response without a matches array', () => {
    expect(parseJobMatches({}, allowed)).toBeNull();
    expect(parseJobMatches({ matches: 'job-johnson' }, allowed)).toBeNull();
  });
});
