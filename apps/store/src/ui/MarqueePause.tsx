import { useState } from 'react';
import { Icon } from './kit.tsx';

/** State for a running band (.mq) that its visitor can stop (WCAG 2.2.2: moving text must be pausable). */
export function useMarqueePause(): [boolean, () => void] {
  const [paused, setPaused] = useState(false);
  return [paused, () => setPaused((p) => !p)];
}

/**
 * The small Pause / Play button of a running band. Put it inside the band (position: relative) and add
 * `is-paused` to the band while paused (styles/base.css stops the track).
 */
export function MarqueePause({ paused, onToggle, label }: { paused: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" className="mq-pause" aria-pressed={paused} aria-label={`${paused ? 'Play' : 'Pause'} ${label}`} onClick={onToggle}>
      <Icon name={paused ? 'play' : 'pause'} />
    </button>
  );
}
