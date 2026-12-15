import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/format.ts';
import { reduced } from '../motion/motion.ts';
import { Icon } from './kit.tsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex="0"]';

/**
 * A drawer or overlay (styles/shell.css .lay): slides in from a side, the top, or fades in over
 * the page. Focus moves in and stays inside; Escape and the veil close it; the page behind does not
 * scroll; focus returns where it was. Stays mounted for the slide-out, then unmounts.
 */
export function Layer({ open, onClose, side = 'right', label, children }: { open: boolean; onClose: () => void; side?: 'right' | 'left' | 'top' | 'center'; label: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (open) {
      setMounted(true);
      // two frames: the panel is drawn off screen first, then slides in
      let b = 0;
      const a = requestAnimationFrame(() => (b = requestAnimationFrame(() => setShown(true))));
      return () => {
        cancelAnimationFrame(a);
        cancelAnimationFrame(b);
      };
    }
    setShown(false);
    if (!mounted) return;
    const t = setTimeout(() => setMounted(false), reduced() ? 0 : 560);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    document.body.classList.add('is-locked');
    const t = setTimeout(() => {
      const p = panel.current;
      (p?.querySelector<HTMLElement>('[data-autofocus]') ?? p)?.focus({ preventScroll: true });
    }, 60);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      }
      if (e.key === 'Tab' && panel.current) {
        const f = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', key);
      document.body.classList.remove('is-locked');
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);

  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(
    <div className={cx('lay', `lay-${side}`, shown && 'open')}>
      <button type="button" className="lay-veil" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <div ref={panel} className="lay-panel" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A drawer's standard frame: title row with a close button, scrolling body, optional footer. */
export function DrawerFrame({ title, onClose, closeLabel = 'Close', children, footer, bodyClass }: { title: ReactNode; onClose: () => void; closeLabel?: string; children: ReactNode; footer?: ReactNode; bodyClass?: string }) {
  return (
    <div className="drw">
      <div className="drw-top">
        {typeof title === 'string' ? <p className="d4">{title}</p> : title}
        <button type="button" className="icon-btn" onClick={onClose} aria-label={closeLabel} data-autofocus>
          <Icon name="close" />
        </button>
      </div>
      <div className={cx('drw-body', bodyClass)}>{children}</div>
      {footer && <div className="drw-foot">{footer}</div>}
    </div>
  );
}
