import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/format.ts';
import { Icon } from './kit.tsx';

export type DropdownOption = { value: string; label: ReactNode; text?: string; disabled?: boolean };

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * The store's dropdown: a button that opens its own list (no native select).
 * Keyboard: arrows, Home/End, Enter/Space to pick, Escape to close, letters jump to an option.
 * The list opens upward when there is no room below.
 */
export function Dropdown({
  id,
  value,
  onChange,
  options,
  placeholder = 'Choose',
  className,
  invalid,
  disabled,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  align = 'start',
  empty,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  /** Classes for the button (size, border colour). */
  className?: string;
  invalid?: boolean;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  align?: 'start' | 'end';
  /** Shown in the open list when there are no options (an empty list showed as a thin bar). */
  empty?: ReactNode;
}) {
  const auto = useId();
  const bid = id ?? `dd${auto}`;
  const listId = `${bid}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];
  const textOf = (o: DropdownOption) => (o.text ?? (typeof o.label === 'string' ? o.label : '')).toLowerCase();

  const step = (from: number, dir: 1 | -1) => {
    for (let i = 1; i <= options.length; i++) {
      const n = (from + dir * i + options.length) % options.length;
      if (!options[n]?.disabled) return n;
    }
    return from;
  };

  const openList = (at = selectedIndex >= 0 ? selectedIndex : step(-1, 1)) => {
    if (disabled) return;
    setActive(at);
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close();
  };

  // Choose a side before paint so the list never flashes in the wrong place.
  useIsoLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const need = Math.min(320, Math.max(options.length, 2) * 44 + 8);
    setUp(window.innerHeight - r.bottom < need + 8 && r.top > window.innerHeight - r.bottom);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const typeAhead = (key: string) => {
    const now = Date.now();
    typed.current = { text: now - typed.current.at > 600 ? key : typed.current.text + key, at: now };
    const q = typed.current.text.toLowerCase();
    const from = open ? active : selectedIndex;
    const order = options.map((_, i) => (from + 1 + i) % options.length);
    const can = (i: number, prefix: string) => {
      const o = options[i];
      return !!o && !o.disabled && textOf(o).startsWith(prefix);
    };
    const hit = order.find((i) => can(i, q)) ?? order.find((i) => can(i, q.slice(0, 1)));
    const o = hit === undefined ? undefined : options[hit];
    if (hit === undefined || !o) return;
    if (open) setActive(hit);
    else if (o.value !== value) onChange(o.value);
  };

  const onKey = (e: KeyboardEvent) => {
    const k = e.key;
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault();
        openList(k === 'ArrowUp' && selectedIndex < 0 ? step(0, -1) : undefined);
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typeAhead(k);
      return;
    }
    if (k === 'ArrowDown') setActive((a) => step(a, 1));
    else if (k === 'ArrowUp') setActive((a) => step(a, -1));
    else if (k === 'Home') setActive(step(-1, 1));
    else if (k === 'End') setActive(step(0, -1));
    else if (k === 'Enter' || k === ' ') pick(active);
    else if (k === 'Escape') close();
    else if (k === 'Tab') return setOpen(false);
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typeAhead(k);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        id={bid}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={cx('flex w-full cursor-pointer items-center justify-between gap-3 rounded-[2px] border bg-paper px-3.5 text-left outline-none transition-colors focus-visible:border-ink disabled:cursor-not-allowed disabled:opacity-50', open && 'border-ink', className)}
      >
        <span className={cx('min-w-0 flex-1 truncate', !selected && 'text-ink-3')}>{selected ? selected.label : placeholder}</span>
        <Icon name="chevron-down" className={cx('size-4 shrink-0 transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-labelledby={ariaLabel ? undefined : bid}
          aria-label={ariaLabel}
          tabIndex={-1}
          className={cx(
            'absolute z-40 max-h-80 max-w-[calc(100vw-2rem)] min-w-full overflow-y-auto overscroll-contain rounded-[2px] border border-ink bg-paper py-1 shadow-[0_12px_32px_-12px_rgba(0,0,0,.25)]',
            up ? 'bottom-full mb-1' : 'top-full mt-1',
            align === 'end' ? 'right-0' : 'left-0',
          )}
        >
          {!options.length && (
            <li role="presentation" className="px-3.5 py-3 text-[14px] whitespace-normal text-ink-2">
              {empty ?? 'Nothing to choose yet.'}
            </li>
          )}
          {options.map((o, i) => {
            const isSel = i === selectedIndex;
            return (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={isSel}
                aria-disabled={o.disabled || undefined}
                onPointerMove={() => !o.disabled && active !== i && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
                className={cx(
                  'flex min-h-11 cursor-pointer items-center justify-between gap-4 px-3.5 py-2 text-[14px] sm:whitespace-nowrap',
                  i === active && 'bg-soft',
                  isSel && 'font-medium',
                  o.disabled && 'cursor-not-allowed text-ink-3',
                )}
              >
                <span className="min-w-0 flex-1">{o.label}</span>
                {isSel && <Icon name="check" className="size-4 shrink-0" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
