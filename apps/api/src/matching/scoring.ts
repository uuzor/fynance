export interface CandidateFeatures {
  daysFromVisit: number | null;
  crewOnSite: boolean;
  crewNearby: boolean;
  categoryOverlap: number;
  amountFit: number;
  distanceKm: number | null;
  prior: number;
}

export interface Weights {
  date: number;
  crew: number;
  category: number;
  amount: number;
  geo: number;
  prior: number;
}

/** v1 weights. They sum to 1 so the score reads as a probability-like value. */
export const DEFAULT_WEIGHTS: Weights = {
  date: 0.3,
  crew: 0.25,
  category: 0.15,
  amount: 0.15,
  geo: 0.05,
  prior: 0.1,
};

export const MODEL_VERSION = 'rules-v1';

export const DEFAULT_THRESHOLDS = { auto: 0.9, ask: 0.55 };

export interface ScoreBreakdown {
  score: number;
  signals: Record<string, number>;
}

export type Verdict = 'auto_propose' | 'ask' | 'queue';

const clamp = (value: number) =>
  Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

/** Three days either side of a visit still reads as plausible. */
export function dateFit(days: number | null): number {
  if (days === null) return 0.1;
  return Math.exp(-Math.abs(days) / 3);
}

export function crewFit(onSite: boolean, nearby: boolean): number {
  if (onSite) return 1;
  return nearby ? 0.5 : 0;
}

export function geoFit(distanceKm: number | null): number {
  if (distanceKm === null) return 0.5;
  return Math.exp(-Math.abs(distanceKm) / 5);
}

/**
 * 1 while the purchase fits inside the remaining material budget, decaying as
 * it overruns. A job with no estimate is neutral rather than penalised.
 */
export function amountFit(
  amountCents: number,
  budgetCents: number,
  spentCents: number,
): number {
  if (budgetCents <= 0) return 0.5;
  const remaining = Math.max(budgetCents - spentCents, 0);
  if (amountCents <= remaining) return 1;
  return clamp(remaining / amountCents);
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'job',
  'install',
  'repair',
  'service',
]);

function tokens(input: string): Set<string> {
  return new Set(
    input
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length > 2 && !STOP_WORDS.has(token)),
  );
}

/** Cheap stand-in for estimate line matching: vendor text against job title. */
export function tokenOverlap(
  left: string | null,
  right: string | null,
): number {
  if (!left || !right) return 0;
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

export function scoreCandidate(
  features: CandidateFeatures,
  weights: Weights = DEFAULT_WEIGHTS,
): ScoreBreakdown {
  const signals = {
    date: dateFit(features.daysFromVisit),
    crew: crewFit(features.crewOnSite, features.crewNearby),
    category: clamp(features.categoryOverlap),
    amount: clamp(features.amountFit),
    geo: geoFit(features.distanceKm),
    prior: clamp(features.prior),
  };

  const score =
    signals.date * weights.date +
    signals.crew * weights.crew +
    signals.category * weights.category +
    signals.amount * weights.amount +
    signals.geo * weights.geo +
    signals.prior * weights.prior;

  return { score: Math.round(score * 10_000) / 10_000, signals };
}

export function verdict(
  score: number,
  thresholds = DEFAULT_THRESHOLDS,
): Verdict {
  if (score >= thresholds.auto) return 'auto_propose';
  if (score >= thresholds.ask) return 'ask';
  return 'queue';
}
