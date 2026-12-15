import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysAgoIso, dateTime, setTimeZone } from './format.ts';

beforeEach(() => {
  setTimeZone('Asia/Beirut');
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('dateTime shows the year only when it is not this year (P4.20)', () => {
  it('this year: day, month and time', () => {
    expect(dateTime('2026-03-05T12:30:00Z')).toBe('5 Mar, 14:30');
  });
  it('another year: the year is added', () => {
    expect(dateTime('2025-12-05T12:30:00Z')).toBe('5 Dec 2025, 14:30');
    expect(dateTime('2027-01-05T12:30:00Z')).toBe('5 Jan 2027, 14:30');
  });
  it('judges the year in the store time zone, not UTC', () => {
    // 22:30 UTC on 31 Dec 2025 is already 1 Jan 2026 in Beirut: this year
    expect(dateTime('2025-12-31T22:30:00Z')).toBe('1 Jan, 00:30');
    // 22:30 UTC on 31 Dec 2026 is 1 Jan 2027 in Beirut: next year
    expect(dateTime('2026-12-31T22:30:00Z')).toBe('1 Jan 2027, 00:30');
  });
  it('empty is a dash', () => {
    expect(dateTime(null)).toBe('—');
    expect(dateTime(undefined)).toBe('—');
  });
});

describe('daysAgoIso (P5.1: the activity window counts back from now)', () => {
  it('24 hours is the last 24 hours, not since midnight', () => {
    expect(daysAgoIso(1)).toBe('2026-12-14T10:00:00.000Z');
    expect(daysAgoIso(7)).toBe('2026-12-08T10:00:00.000Z');
    expect(daysAgoIso(30, Date.parse('2026-12-15T00:00:00Z'))).toBe('2026-11-15T00:00:00.000Z');
  });
});
