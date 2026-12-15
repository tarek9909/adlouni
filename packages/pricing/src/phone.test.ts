import { describe, expect, it } from 'vitest';
import { normalizePhone } from './phone.ts';

describe('normalizePhone', () => {
  it.each([
    ['70 123 456', '+96170123456'],
    ['070123456', '+96170123456'],
    ['03 123 456', '+9613123456'],
    ['03123456', '+9613123456'],
    ['961 70 123 456', '+96170123456'],
    ['96170123456', '+96170123456'],
    ['+961 70 123 456', '+96170123456'],
    ['0096170123456', '+96170123456'],
    ['81 234 567', '+96181234567'],
    ['(76) 123-456', '+96176123456'],
    ['+44 7700 900123', '+447700900123'],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it.each(['123456', '04 123 456', '01 234 567', '70 12', 'abc', '', '+0961', '70 123 45678'])('rejects %s', (input) => expect(normalizePhone(input)).toBeNull());

  it('uses another default country code', () => {
    expect(normalizePhone('7700 900123', '44')).toBe('+447700900123');
    expect(normalizePhone('44 7700 900123', '44')).toBe('+447700900123');
  });
});
