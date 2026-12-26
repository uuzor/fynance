import {
  amountFit,
  crewFit,
  dateFit,
  DEFAULT_WEIGHTS,
  scoreCandidate,
  tokenOverlap,
  verdict,
  type CandidateFeatures,
} from './scoring.js';

const best: CandidateFeatures = {
  daysFromVisit: 0,
  crewOnSite: true,
  crewNearby: true,
  categoryOverlap: 1,
  amountFit: 1,
  distanceKm: 0,
  prior: 1,
};

describe('signal functions', () => {
  it('decays date fit over three days', () => {
    expect(dateFit(0)).toBe(1);
    expect(dateFit(3)).toBeCloseTo(Math.exp(-1), 5);
    expect(dateFit(-3)).toBeCloseTo(Math.exp(-1), 5);
    expect(dateFit(null)).toBe(0.1);
  });

  it('prefers a crew member on site over one nearby', () => {
    expect(crewFit(true, false)).toBe(1);
    expect(crewFit(false, true)).toBe(0.5);
    expect(crewFit(false, false)).toBe(0);
  });

  it('fits the amount inside the remaining budget', () => {
    expect(amountFit(10_000, 50_000, 0)).toBe(1);
    expect(amountFit(60_000, 50_000, 0)).toBeCloseTo(0.8333, 3);
    expect(amountFit(10_000, 0, 0)).toBe(0.5);
    expect(amountFit(10_000, 50_000, 50_000)).toBe(0);
  });

  it('matches vendor tokens against job titles', () => {
    expect(tokenOverlap('Home Depot', 'Home Depot run')).toBe(1);
    expect(tokenOverlap('Home Depot', 'Johnson install')).toBe(0);
    expect(tokenOverlap(null, 'Johnson install')).toBe(0);
  });
});

describe('scoreCandidate', () => {
  it('sums to one when every signal is perfect', () => {
    const { score, signals } = scoreCandidate(best);
    expect(score).toBeCloseTo(1, 4);
    expect(signals.date).toBe(1);
  });

  it('weights sum to one', () => {
    const total = Object.values(DEFAULT_WEIGHTS).reduce(
      (sum, weight) => sum + weight,
      0,
    );
    expect(total).toBeCloseTo(1, 5);
  });

  it('ranks a same day job above a distant one', () => {
    const near = scoreCandidate(best).score;
    const far = scoreCandidate({
      ...best,
      daysFromVisit: 6,
      crewOnSite: false,
    }).score;
    expect(near).toBeGreaterThan(far);
  });

  it('treats an unknown vendor as neutral, not disqualifying', () => {
    const { score } = scoreCandidate({ ...best, categoryOverlap: 0 });
    expect(score).toBeGreaterThan(0.8);
  });
});

describe('verdict', () => {
  it('maps scores to the three bands', () => {
    expect(verdict(0.95)).toBe('auto_propose');
    expect(verdict(0.9)).toBe('auto_propose');
    expect(verdict(0.7)).toBe('ask');
    expect(verdict(0.55)).toBe('ask');
    expect(verdict(0.54)).toBe('queue');
  });
});
