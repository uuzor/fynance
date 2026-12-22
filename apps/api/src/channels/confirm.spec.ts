import { parseConfirmReply } from './confirm.js';

describe('parseConfirmReply', () => {
  it('accepts the first candidate', () => {
    expect(parseConfirmReply('Y', 3)).toEqual({ kind: 'accept', index: 0 });
    expect(parseConfirmReply('yes', 3)).toEqual({ kind: 'accept', index: 0 });
    expect(parseConfirmReply('1', 3)).toEqual({ kind: 'accept', index: 0 });
  });

  it('maps a number to its candidate', () => {
    expect(parseConfirmReply('2', 3)).toEqual({ kind: 'accept', index: 1 });
    expect(parseConfirmReply('3.', 3)).toEqual({ kind: 'accept', index: 2 });
  });

  it('refuses an index that was never offered', () => {
    expect(parseConfirmReply('7', 3)).toEqual({ kind: 'unknown' });
    expect(parseConfirmReply('2', 1)).toEqual({ kind: 'unknown' });
  });

  it('reads a rejection', () => {
    expect(parseConfirmReply('n', 3)).toEqual({ kind: 'reject' });
    expect(parseConfirmReply('Nope', 3)).toEqual({ kind: 'reject' });
  });

  it('treats anything else as a new message', () => {
    expect(parseConfirmReply('480 home depot', 3)).toEqual({ kind: 'unknown' });
    expect(parseConfirmReply('', 3)).toEqual({ kind: 'unknown' });
  });
});
