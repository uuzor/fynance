export interface ParsedAmount {
  cents: number;
  /** The text with the amount removed, used as a vendor hint. */
  remainder: string;
}

const AMOUNT = /(?:\$|usd\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i;

/**
 * Pull a dollar amount out of a short message such as "480 home depot" or
 * "$1,234.56 ace". Returns null when there is no plausible amount.
 */
export function parseAmount(input: string): ParsedAmount | null {
  const match = AMOUNT.exec(input);
  if (!match) return null;

  const whole = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(whole)) return null;

  const fractionText = match[2] ?? '';
  const fraction = fractionText ? Number(fractionText.padEnd(2, '0')) : 0;
  const cents = whole * 100 + fraction;

  // Zero and absurd values are almost always a misread date or a job number.
  if (cents <= 0 || cents > 10_000_000) return null;

  const remainder = `${input.slice(0, match.index)} ${input.slice(match.index + match[0].length)}`
    .replace(/\s+/g, ' ')
    .replace(/^[-,:;]+|[-,:;]+$/g, '')
    .trim();

  return { cents, remainder };
}

/** Best-effort vendor name from the leftover text. */
export function vendorHint(input: string): string | null {
  const cleaned = input
    .replace(/[^\p{L}\p{N}\s&'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2) return null;
  return cleaned.slice(0, 120);
}
