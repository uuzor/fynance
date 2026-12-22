export type ConfirmReply =
  | { kind: 'accept'; index: number }
  | { kind: 'reject' }
  | { kind: 'unknown' };

const YES = new Set(['y', 'yes', 'yep', 'ok', 'okay', 'correct', 'sure', '1']);
const NO = new Set(['n', 'no', 'nope', 'wrong', 'skip', '0']);

/**
 * Read a reply to "Reply Y or 2 for Maple St". `candidateCount` bounds the
 * index so "7" cannot select a job that was never offered.
 */
export function parseConfirmReply(input: string, candidateCount: number): ConfirmReply {
  const text = input.trim().toLowerCase().replace(/[.!]$/, '');
  if (!text) return { kind: 'unknown' };

  if (YES.has(text)) return { kind: 'accept', index: 0 };
  if (NO.has(text)) return { kind: 'reject' };

  const numeric = /^(\d{1,2})$/.exec(text);
  if (numeric) {
    const index = Number(numeric[1]) - 1;
    if (index >= 0 && index < candidateCount) return { kind: 'accept', index };
  }

  return { kind: 'unknown' };
}
