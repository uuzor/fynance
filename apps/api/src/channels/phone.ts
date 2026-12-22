/**
 * Normalise a phone number to E.164 so provider formats (Twilio `+15551234567`,
 * WhatsApp `15551234567`) resolve to the same worker row.
 */
export function toE164(input: string, defaultCountryCode = '1'): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    const rest = digits.slice(1).replace(/\D/g, '');
    return rest.length >= 8 && rest.length <= 15 ? `+${rest}` : null;
  }

  const national = digits.replace(/\D/g, '');
  if (national.startsWith('00')) {
    const rest = national.slice(2);
    return rest.length >= 8 && rest.length <= 15 ? `+${rest}` : null;
  }
  if (national.length === 10) return `+${defaultCountryCode}${national}`;
  if (national.length === 11 && national.startsWith(defaultCountryCode)) return `+${national}`;
  return national.length >= 8 && national.length <= 15 ? `+${national}` : null;
}
