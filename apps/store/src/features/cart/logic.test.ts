import { describe, expect, it } from 'vitest';
import { addableQty, codeNote, focusIndexAfterRemove, NEUTRAL_PHONE_NOTE, quoteState, stockLimit } from './logic.ts';

const rejected = (reason: string, message = 'No.') => ({ code: { status: 'rejected' as const, reason, message } });

describe('P2.12 a code tied to a phone number', () => {
  it('is neutral in the drawer (no number known), an error at checkout', () => {
    expect(codeNote(rejected('wrong_phone', 'This code belongs to a different phone number.'), false)).toEqual({ tone: 'neutral', text: NEUTRAL_PHONE_NOTE });
    expect(codeNote(rejected('wrong_phone', 'This code belongs to a different phone number.'), true)).toEqual({ tone: 'bad', text: 'This code belongs to a different phone number.' });
  });
  it('other rejections are errors either way; applied and none are quiet', () => {
    expect(codeNote(rejected('expired', 'This code has expired.'), false)?.tone).toBe('bad');
    expect(codeNote({ code: { status: 'applied', discountCents: 100, freeDelivery: false } }, true)?.tone).toBe('ok');
    expect(codeNote({ code: { status: 'none' } }, true)).toBeNull();
    expect(codeNote(undefined, true)).toBeNull();
  });
});

describe('P7.11 where focus goes after a line is removed', () => {
  it('the line that took its place, else the one before, else nowhere', () => {
    expect(focusIndexAfterRemove(3, 0)).toBe(0);
    expect(focusIndexAfterRemove(3, 1)).toBe(1);
    expect(focusIndexAfterRemove(3, 2)).toBe(1); // the last one: the new last
    expect(focusIndexAfterRemove(1, 0)).toBe(-1); // empty cart: the drawer title
  });
});

describe('P2.11 the totals area', () => {
  it('is an error only when the quote failed and is not being retried', () => {
    expect(quoteState({ isError: true, isFetching: false, data: undefined })).toBe('error');
    expect(quoteState({ isError: true, isFetching: true, data: undefined })).toBe('loading');
    expect(quoteState({ isError: false, isFetching: false, data: {} })).toBe('ok');
    expect(quoteState({ isError: false, isFetching: true, data: undefined })).toBe('loading');
  });
});

describe('P2.13 quantity against stock', () => {
  it('the cart line stops at the stock the quote reports', () => {
    expect(stockLimit({ qty: 3, available: 3 }, 3)).toEqual({ atLimit: true, left: 3 });
    expect(stockLimit({ qty: 2, available: 3 }, 2)).toEqual({ atLimit: false, left: 3 });
    expect(stockLimit(undefined, 2)).toEqual({ atLimit: false, left: null });
  });
  it('the product page counts what the cart holds against "left"', () => {
    expect(addableQty(3, 0)).toBe(3);
    expect(addableQty(3, 2)).toBe(1);
    expect(addableQty(3, 3)).toBe(0);
    expect(addableQty(null, 0)).toBe(10);
    expect(addableQty(null, 15)).toBe(5); // the cart's own limit of 20
    expect(addableQty(undefined, 20)).toBe(0);
  });
});
