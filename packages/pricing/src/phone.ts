/**
 * One phone rule for the store, the dashboard and the API.
 * Numbers are stored in E.164 ("+96170123456"). Without a "+" the store's country code is added.
 * In Lebanon (961) only mobiles are accepted: 03, 70, 71, 76, 78, 79 and 81. A number that already
 * starts with the country code ("961 70 123 456") is read as international, never prefixed twice.
 */
const E164 = /^\+[1-9][0-9]{6,14}$/;
const LB_MOBILE = /^(3[0-9]{6}|(7[016789]|81)[0-9]{6})$/;

export function normalizePhone(input: string, defaultCountryCode = '961'): string | null {
  let s = input.replace(/[^\d+]/g, '');
  if (!/^\+?[0-9]+$/.test(s)) return null;
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) {
    s = s.replace(/^0+/, '');
    // "96170123456": already carries the country code. Lebanese national numbers never start with 9,
    // so for 961 this is unambiguous; for other codes require enough digits to be a full number.
    const intl = defaultCountryCode === '961' ? s.startsWith('961') : s.startsWith(defaultCountryCode) && s.length > defaultCountryCode.length + 6;
    s = intl ? `+${s}` : `+${defaultCountryCode}${s}`;
  }
  if (!E164.test(s)) return null;
  if (s.startsWith('+961') && !LB_MOBILE.test(s.slice(4))) return null;
  return s;
}
