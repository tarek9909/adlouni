// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { setHeroProgress } from './motion.ts';

describe('home banner scroll effect (P7.5)', () => {
  const hero = () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetHeight', { value: 800 });
    return el;
  };
  it('sets --hp from the scroll position when motion is allowed', () => {
    const el = hero();
    setHeroProgress(el, 400, false);
    expect(el.style.getPropertyValue('--hp')).toBe('0.500');
    setHeroProgress(el, 4000, false);
    expect(el.style.getPropertyValue('--hp')).toBe('1.000');
  });
  it('sets nothing, and clears an earlier value, when the visitor asks for reduced motion', () => {
    const el = hero();
    setHeroProgress(el, 400, false);
    setHeroProgress(el, 400, true);
    expect(el.style.getPropertyValue('--hp')).toBe('');
    setHeroProgress(el, 700, true);
    expect(el.style.getPropertyValue('--hp')).toBe('');
  });
});
