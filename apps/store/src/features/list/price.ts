import { useEffect, useRef, useState } from 'react';

export interface Price {
  min: string;
  max: string;
}

const clean = (s: string) => s.replace(/[^\d.]/g, '');

/**
 * The price boxes of the filters: what is typed applies to the list 500 ms after typing stops,
 * at once on `flush` (the filter panel's "Show N pieces" button and closing it), and never after
 * `cancel` (Clear). Without the flush a price typed just before the panel closed could be lost,
 * and without the cancel a pending price came back after Clear.
 */
export function usePriceDraft(applied: Price, apply: (p: Price) => void, delay = 500) {
  const [draft, setDraft] = useState<Price>({ min: applied.min, max: applied.max });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useRef({ draft, applied, apply });
  live.current = { draft, applied, apply };

  // the address changed (a chip, Clear, the back button): the boxes follow it
  useEffect(() => {
    setDraft({ min: applied.min, max: applied.max });
  }, [applied.min, applied.max]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (d: Price) => {
    const next = { min: clean(d.min), max: clean(d.max) };
    const { applied: a, apply: go } = live.current;
    if (next.min !== a.min || next.max !== a.max) go(next);
  };
  const type = (k: keyof Price, v: string) => {
    const d = { ...live.current.draft, [k]: v };
    live.current.draft = d;
    setDraft(d);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(live.current.draft), delay);
  };
  const flush = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    send(live.current.draft);
  };
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setDraft({ min: '', max: '' });
  };
  return { draft, type, flush, cancel };
}
