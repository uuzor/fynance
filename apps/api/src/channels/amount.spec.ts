import { parseAmount, vendorHint } from './amount.js';

describe('parseAmount', () => {
  it('reads a bare dollar amount', () => {
    expect(parseAmount('480')).toEqual({ cents: 48000, remainder: '' });
  });

  it('reads cents and thousands separators', () => {
    expect(parseAmount('$1,234.56')).toEqual({ cents: 123456, remainder: '' });
  });

  it('keeps the vendor text as a remainder', () => {
    expect(parseAmount('480 home depot')).toEqual({ cents: 48000, remainder: 'home depot' });
  });

  it('handles the amount after the vendor', () => {
    expect(parseAmount('home depot 480')).toEqual({ cents: 48000, remainder: 'home depot' });
  });

  it('treats a trailing single decimal as tens of cents', () => {
    expect(parseAmount('12.5')).toEqual({ cents: 1250, remainder: '' });
  });

  it('ignores messages with no amount', () => {
    expect(parseAmount('no amount here')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });

  it('rejects zero and absurd values', () => {
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('99999999999')).toBeNull();
  });
});

describe('vendorHint', () => {
  it('normalises punctuation and spacing', () => {
    expect(vendorHint('  Home   Depot #123 ')).toBe('Home Depot 123');
  });

  it('returns null for nothing useful', () => {
    expect(vendorHint(' - ')).toBeNull();
  });
});
