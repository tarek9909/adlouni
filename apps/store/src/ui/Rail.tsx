import { useEffect, useRef, useState, type ReactNode } from 'react';
import { reduced } from '../motion/motion.ts';
import { Icon } from './kit.tsx';

/** A sideways rail's scroll state: previous/next buttons and a progress bar (styles/base.css .rail). */
export function useRail() {
  const ref = useRef<HTMLDivElement>(null);
  const [s, set] = useState({ at: 0, width: 30, start: true, end: false });
  useEffect(() => {
    const r = ref.current;
    if (!r) return;
    const upd = () => {
      const { scrollLeft: x, scrollWidth: w, clientWidth: cw } = r;
      set({ at: (x / Math.max(1, cw)) * 100, width: Math.min(1, cw / Math.max(1, w)) * 100, start: x < 4, end: x > w - cw - 4 });
    };
    upd();
    r.addEventListener('scroll', upd, { passive: true });
    addEventListener('resize', upd);
    return () => {
      r.removeEventListener('scroll', upd);
      removeEventListener('resize', upd);
    };
  }, []);
  const by = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.82, behavior: reduced() ? 'auto' : 'smooth' });
  const buttons = (label: string) => (
    <>
      <button className="round" type="button" onClick={() => by(-1)} disabled={s.start} aria-label={`Previous ${label}`}>
        <Icon name="arrow-l" />
      </button>
      <button className="round" type="button" onClick={() => by(1)} disabled={s.end} aria-label={`More ${label}`}>
        <Icon name="arrow" />
      </button>
    </>
  );
  const bar = (
    <div className="rail-bar" aria-hidden>
      <i style={{ width: `${s.width}%`, transform: `translateX(${s.at}%)` }} />
    </div>
  );
  const rail = (label: string, children: ReactNode) => (
    <div
      ref={ref}
      className="rail"
      tabIndex={0}
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          by(1);
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          by(-1);
        }
      }}
    >
      {children}
    </div>
  );
  return { buttons, bar, rail };
}
