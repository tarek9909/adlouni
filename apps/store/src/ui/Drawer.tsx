import { AnimatePresence, LazyMotion, m } from 'motion/react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/format.ts';
import { Icon } from './kit.tsx';

// animation features load on first use, keeping them out of the first-load bundle
const features = () => import('motion/react').then((x) => x.domAnimation);

/**
 * Side drawer or bottom sheet (Framer Motion): focus moves in and is trapped,
 * Escape and the backdrop close it, page scroll is locked, focus returns on close.
 */
export function Drawer({
  open,
  onClose,
  side = 'right',
  title,
  children,
  footer,
  width = 'w-[min(440px,100vw)]',
}: {
  open: boolean;
  onClose: () => void;
  side?: 'right' | 'left' | 'bottom';
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>('[data-autofocus], button, a, input, select, textarea')?.focus(), 50);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && panel.current) {
        const f = [...panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')];
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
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
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open, onClose]);

  const from = side === 'right' ? { x: '100%' } : side === 'left' ? { x: '-100%' } : { y: '100%' };
  const place = side === 'right' ? cx('inset-y-0 right-0 h-dvh', width) : side === 'left' ? cx('inset-y-0 left-0 h-dvh', width) : 'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-xl';

  return createPortal(
    <LazyMotion features={features} strict>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50">
            <m.div className="absolute inset-0 bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose} />
            <m.div
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className={cx('absolute flex flex-col bg-paper shadow-2xl', place)}
              initial={from}
              animate={{ x: 0, y: 0 }}
              exit={from}
              transition={{ type: 'tween', ease: [0.2, 0.7, 0.2, 1], duration: 0.28 }}
            >
              <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
                <h2 id={titleId} className="font-display text-lg font-medium tracking-wide">
                  {title}
                </h2>
                <button type="button" onClick={onClose} className="-mr-2 flex size-11 items-center justify-center rounded-full hover:bg-soft" aria-label="Close">
                  <Icon name="close" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
              {footer && <div className="shrink-0 border-t border-line p-5 pb-[max(20px,env(safe-area-inset-bottom))]">{footer}</div>}
            </m.div>
          </div>
        )}
      </AnimatePresence>
    </LazyMotion>,
    document.body,
  );
}
