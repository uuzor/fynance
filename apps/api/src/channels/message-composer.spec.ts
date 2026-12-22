import {
  composeConfirmed,
  composeQuestion,
  formatMoney,
  type CandidateLine,
} from './message-composer.js';

const cost = { amountCents: 48000, currency: 'USD', vendor: 'Home Depot' };

const candidates: CandidateLine[] = [
  { jobId: 'j1', title: 'Johnson install', score: 0.92 },
  { jobId: 'j2', title: 'Maple St', score: 0.71 },
  { jobId: 'j3', title: 'Oak Ave', score: 0.6 },
];

describe('formatMoney', () => {
  it('renders cents as dollars', () => {
    expect(formatMoney(123456)).toBe('$1,234.56');
    expect(formatMoney(48000)).toBe('$480.00');
  });
});

describe('composeQuestion', () => {
  it('asks about a single candidate', () => {
    expect(composeQuestion(cost, [candidates[0]])).toBe(
      'Got $480.00 Home Depot. Johnson install? Reply Y or N.',
    );
  });

  it('numbers the alternatives from two', () => {
    expect(composeQuestion(cost, candidates)).toBe(
      'Got $480.00 Home Depot. Johnson install? Reply Y or 2 for Maple St or 3 for Oak Ave. N for none.',
    );
  });

  it('says so when nothing matches', () => {
    expect(composeQuestion(cost, [])).toContain('No matching job found');
  });

  it('stays inside two SMS segments', () => {
    const long = [
      {
        jobId: 'a',
        title: 'Replace the entire irrigation manifold behind the clubhouse on the north course',
        score: 0.9,
      },
      {
        jobId: 'b',
        title: 'Emergency drainage repair along the eastern property line after the storm',
        score: 0.8,
      },
      {
        jobId: 'c',
        title: 'Seasonal cleanup and mulch refresh for the entrance beds and parking island',
        score: 0.7,
      },
    ].map((candidate) => ({ ...candidate, title: `${candidate.title} ${candidate.title}` }));
    const message = composeQuestion(cost, long);
    expect(message.length).toBeLessThanOrEqual(300);
    expect(message.endsWith('…')).toBe(true);
  });
});

describe('composeConfirmed', () => {
  it('confirms the amount and the job', () => {
    expect(composeConfirmed(cost, 'Johnson install')).toBe('Logged $480.00 to Johnson install.');
  });
});
