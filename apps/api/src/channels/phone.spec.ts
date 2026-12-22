import { toE164 } from './phone.js';

describe('toE164', () => {
  it('keeps an already international number', () => {
    expect(toE164('+15550001111')).toBe('+15550001111');
  });

  it('strips formatting characters', () => {
    expect(toE164('+1 (555) 000-1111')).toBe('+15550001111');
  });

  it('adds the country code to a ten digit number', () => {
    expect(toE164('5550001111')).toBe('+15550001111');
  });

  it('accepts a national number that already carries the country code', () => {
    expect(toE164('15550001111')).toBe('+15550001111');
  });

  it('accepts the 00 international prefix', () => {
    expect(toE164('0015550001111')).toBe('+15550001111');
  });

  it('rejects empty and implausible input', () => {
    expect(toE164('')).toBeNull();
    expect(toE164('   ')).toBeNull();
    expect(toE164('abc')).toBeNull();
    expect(toE164('12345')).toBeNull();
  });
});
