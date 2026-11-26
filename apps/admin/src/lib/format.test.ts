import { describe, expect, it } from 'vitest';
import { addDays, centsToInput, isoToLocalInput, localDay, localInputToIso, money, normalizePhone, parseMoney, setTimeZone, whatsappUrl } from './format.ts';
import { markdownToHtml } from './markdown.ts';

describe('money', () => {
  it('shows cents as dollars, dropping .00', () => {
    expect(money(4000)).toBe('$40');
    expect(money(4050)).toBe('$40.50');
    expect(money(123456789)).toBe('$1,234,567.89');
    expect(money(null)).toBe('—');
  });
  it('parses what people type', () => {
    expect(parseMoney('40')).toBe(4000);
    expect(parseMoney('$40.5')).toBe(4050);
    expect(parseMoney('1,250.99')).toBe(125099);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('1.234')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
  });
  it('round-trips without float drift', () => {
    for (const c of [1, 10, 99, 1999, 2905, 4455, 100001]) expect(parseMoney(centsToInput(c))).toBe(c);
  });
});

describe('phones', () => {
  it('normalises Lebanese local numbers to E.164', () => {
    expect(normalizePhone('70 123 456')).toBe('+96170123456');
    expect(normalizePhone('03/123456')).toBe('+9613123456');
    expect(normalizePhone('+961 70 123 456')).toBe('+96170123456');
    expect(normalizePhone('0096170123456')).toBe('+96170123456');
    expect(normalizePhone('96170123456')).toBe('+96170123456');
    expect(normalizePhone('12')).toBeNull();
  });
  it('builds wa.me links with encoded text', () => {
    expect(whatsappUrl('+96170123456', 'Hi & bye')).toBe('https://wa.me/96170123456?text=Hi%20%26%20bye');
  });
});

describe('store time zone', () => {
  it('converts store-local input to UTC and back (Beirut is UTC+2 in winter, +3 in summer)', () => {
    setTimeZone('Asia/Beirut');
    expect(localInputToIso('2026-12-01T09:30')).toBe('2026-12-01T07:30:00.000Z');
    expect(localInputToIso('2026-07-01T09:30')).toBe('2026-07-01T06:30:00.000Z');
    expect(isoToLocalInput('2026-12-01T07:30:00.000Z')).toBe('2026-12-01T09:30');
    expect(localDay(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
  });
  it('works for other zones', () => {
    setTimeZone('America/New_York');
    expect(localInputToIso('2026-12-01T09:30')).toBe('2026-12-01T14:30:00.000Z');
    setTimeZone('Asia/Beirut');
  });
  it('adds days across month ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('markdown preview', () => {
  it('renders the basics', () => {
    const h = markdownToHtml('# Title\n\nSome **bold** and *it*.\n\n- a\n- b\n\n1. one\n2. two');
    expect(h).toContain('<h2>Title</h2>');
    expect(h).toContain('<strong>bold</strong>');
    expect(h).toContain('<em>it</em>');
    expect(h).toContain('<ul>\n<li>a</li>\n<li>b</li>\n</ul>');
    expect(h).toContain('<ol>');
  });
  it('cannot inject HTML or script links', () => {
    const h = markdownToHtml('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://a.b/c?d="e")');
    expect(h).not.toContain('<img');
    expect(h).not.toContain('javascript:');
    expect(h).toContain('&lt;img');
    expect(h).toContain('href="https://a.b/c?d=&quot;e&quot;"');
  });
});
