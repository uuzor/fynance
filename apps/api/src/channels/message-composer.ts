export interface CandidateLine {
  jobId: string;
  title: string;
  score: number;
}

export interface CostSummary {
  amountCents: number;
  currency: string;
  vendor: string | null;
}

export function formatMoney(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/** Keep the reply inside two SMS segments. */
const MAX_BODY = 300;

function truncate(text: string): string {
  return text.length <= MAX_BODY ? text : `${text.slice(0, MAX_BODY - 1)}…`;
}

/**
 * "Got $480.00 Home Depot. Johnson install? Reply Y or 2 for Maple St."
 * The first candidate is the implied yes, so numbering starts at 2.
 */
export function composeQuestion(
  cost: CostSummary,
  candidates: CandidateLine[],
): string {
  const vendor = cost.vendor ? ` ${cost.vendor}` : '';
  const head = `Got ${formatMoney(cost.amountCents, cost.currency)}${vendor}.`;

  if (candidates.length === 0) {
    return truncate(`${head} No matching job found, the office will place it.`);
  }

  const [first, ...others] = candidates.slice(0, 3);
  const alternatives = others.map(
    (candidate, index) => `${index + 2} for ${candidate.title}`,
  );

  if (alternatives.length === 0) {
    return truncate(`${head} ${first.title}? Reply Y or N.`);
  }

  return truncate(
    `${head} ${first.title}? Reply Y or ${alternatives.join(' or ')}. N for none.`,
  );
}

export function composeNeedAmount(): string {
  return 'Got the photo. What was the total? Reply with the amount, for example 480 or $1,240.50.';
}

export function composeUnknownSender(): string {
  return 'This number is not linked to a crew member yet. Ask the office to add it, then text the receipt again.';
}

export function composeConfirmed(cost: CostSummary, jobTitle: string): string {
  return truncate(
    `Logged ${formatMoney(cost.amountCents, cost.currency)} to ${jobTitle}.`,
  );
}

export function composeRejected(): string {
  return 'Left it in the review queue for the office.';
}

export function composeVoiceUnsupported(): string {
  return 'Voice note saved for the office. I cannot read it yet, so send the total as text, for example "480 home depot".';
}
