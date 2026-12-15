import { afterEach, describe, expect, it, vi } from 'vitest';
import { anySignal, api, ApiError } from './api.ts';

afterEach(() => vi.unstubAllGlobals());

describe('anySignal (P5.16: AbortSignal.any is missing before iOS 17.4)', () => {
  function withoutAny(fn: () => void) {
    const real = AbortSignal.any;
    // @ts-expect-error simulate an old browser
    delete AbortSignal.any;
    try {
      fn();
    } finally {
      AbortSignal.any = real;
    }
  }

  it('aborts when the first signal aborts, with its reason', () => {
    withoutAny(() => {
      expect(typeof AbortSignal.any).toBe('undefined');
      const a = new AbortController();
      const b = new AbortController();
      const s = anySignal([a.signal, b.signal]);
      expect(s.aborted).toBe(false);
      a.abort(new Error('user left'));
      expect(s.aborted).toBe(true);
      expect((s.reason as Error).message).toBe('user left');
    });
  });
  it('aborts when the second one does (the timeout)', () => {
    withoutAny(() => {
      const a = new AbortController();
      const t = new AbortController();
      const s = anySignal([a.signal, t.signal]);
      t.abort(new DOMException('slow', 'TimeoutError'));
      expect(s.aborted).toBe(true);
      expect((s.reason as DOMException).name).toBe('TimeoutError');
    });
  });
  it('is already aborted when one of the signals was', () => {
    withoutAny(() => {
      const a = new AbortController();
      a.abort();
      expect(anySignal([new AbortController().signal, a.signal]).aborted).toBe(true);
    });
  });
  it('uses the built-in one when there is one', () => {
    const a = new AbortController();
    const s = anySignal([a.signal, new AbortController().signal]);
    a.abort();
    expect(s.aborted).toBe(true);
  });
});

describe('requests still work in a browser without AbortSignal.any', () => {
  it('sends a GET with a caller signal and answers', async () => {
    const real = AbortSignal.any;
    // @ts-expect-error simulate an old browser
    delete AbortSignal.any;
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
      const ctrl = new AbortController();
      await expect(api.get('/x', { signal: ctrl.signal })).resolves.toEqual({ ok: 1 });
      const init = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit;
      expect(init.signal).toBeInstanceOf(AbortSignal);
    } finally {
      AbortSignal.any = real;
    }
  });
  it('a caller abort still surfaces as an abort, not a network error', async () => {
    const real = AbortSignal.any;
    // @ts-expect-error simulate an old browser
    delete AbortSignal.any;
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))),
      );
      const ctrl = new AbortController();
      const p = api.get('/x', { signal: ctrl.signal });
      ctrl.abort();
      await expect(p).rejects.toMatchObject({ name: 'AbortError' });
      await expect(p).rejects.not.toBeInstanceOf(ApiError);
    } finally {
      AbortSignal.any = real;
    }
  });
});
