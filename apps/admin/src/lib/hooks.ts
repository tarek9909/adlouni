import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../ui/overlay.tsx';
import { useBlocker, useSearchParams } from 'react-router';

/**
 * Filters live in the address bar (plan section 11), so a list can be bookmarked,
 * shared or reloaded without losing its place. Defaults are left out of the URL.
 */
export function useUrlState<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const [params, setParams] = useSearchParams();
  const key = params.toString();
  const value = useMemo(() => {
    const out = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = params.get(k);
      if (v !== null) (out as Record<string, string>)[k] = v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (patch: Partial<T>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '' || v === defaults[k]) next.delete(k);
            else next.set(k, v as string);
          }
          return next;
        },
        { replace: true },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );
  return [value, set];
}

/**
 * Warns before leaving a page with unsaved changes. Moving to another dashboard page asks in
 * our own popup (render `guard.dialog`). Closing the tab or reloading still gets the browser's
 * own "Leave site?" box: browsers do not let a page replace that one.
 */
export function useUnsavedGuard(dirty: boolean) {
  // a ref, so a save can let the very next navigation through before React re-renders
  const allowed = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !allowed.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const dialog = createElement(ConfirmDialog, {
    open: blocker.state === 'blocked',
    onOpenChange: (open: boolean) => {
      if (!open && blocker.state === 'blocked') blocker.reset();
    },
    title: 'Leave without saving?',
    description: 'You have changes on this page that are not saved yet. If you leave, they are lost.',
    confirmLabel: 'Leave without saving',
    cancelLabel: 'Stay on this page',
    danger: true,
    onConfirm: () => {
      if (blocker.state === 'blocked') blocker.proceed();
      return false; // the page unmounts; nothing to close
    },
  });
  return {
    /** render this on the page: the "Leave without saving?" popup */
    dialog,
    /** call right before navigating away after a successful save */
    allowLeave: () => {
      allowed.current = true;
    },
  };
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    h();
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

export function useDocumentVisible(): boolean {
  const [v, setV] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const h = () => setV(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, []);
  return v;
}

/** Set of selected row ids that resets when the list's filters change */
export function useSelection(resetKey: string) {
  const [selected, setSelected] = useState<Set<string | number>>(new Set());
  const prev = useRef(resetKey);
  useEffect(() => {
    if (prev.current !== resetKey) {
      prev.current = resetKey;
      setSelected(new Set());
    }
  }, [resetKey]);
  return [selected, setSelected] as const;
}

/** Small form-state helper: values, set one field, dirty flag, field errors from the server. */
export function useForm<T extends Record<string, unknown>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const [base, setBase] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = useCallback(<K extends keyof T>(k: K, v: T[K]) => {
    setValues((p) => ({ ...p, [k]: v }));
    setErrors((e) => {
      if (!(k as string in e)) return e;
      const n = { ...e };
      delete n[k as string];
      return n;
    });
  }, []);
  const reset = useCallback((v: T) => {
    setValues(v);
    setBase(v);
    setErrors({});
  }, []);
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(base), [values, base]);
  const changed = useMemo(() => {
    const out: Partial<T> = {};
    for (const k of Object.keys(values) as (keyof T)[]) if (JSON.stringify(values[k]) !== JSON.stringify(base[k])) out[k] = values[k];
    return out;
  }, [values, base]);
  const setServerErrors = useCallback((issues: { path: string; message: string }[]) => {
    const e: Record<string, string> = {};
    for (const i of issues) e[i.path.split('.')[0] || '_'] ??= i.message;
    setErrors(e);
  }, []);
  return { values, set, setValues, reset, dirty, changed, errors, setErrors, setServerErrors };
}

/** A small preference remembered on this device (for example list or grid view). */
export function useStoredState<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  });
  const set = useCallback(
    (v: T) => {
      localStorage.setItem(key, v);
      setValue(v);
    },
    [key],
  );
  return [value, set];
}
