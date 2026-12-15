/**
 * The store's motion layer (docs/store-restyle-plan.md, section 4): no libraries, about 2 KB.
 *
 * - Reveals: elements with data-rv get a data-in attribute as they come into view (styles/base.css
 *   animates them). An attribute, not a class, so a React re-render never takes it away.
 * - Ink in: words (.ink-in .w) take their ink as the sentence scrolls through the screen.
 * - Parallax: elements with data-plx="0.05" drift against the scroll.
 * - The home banner (.hero) gets --hp, 0 to 1 as the page rises over it.
 *
 * What is on screen when the app starts is shown at once (the server already drew it): only what
 * comes later animates. Everything is skipped for visitors who ask for reduced motion.
 */
export const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

let started = false;
let io: IntersectionObserver | null = null;
const seen = new WeakSet<Element>();
let inks: Array<{ el: Element; ws: HTMLElement[] }> = [];
let plx: HTMLElement[] = [];
let raf = 0;

function show(el: Element) {
  el.setAttribute('data-in', '');
}

function scan(root: ParentNode = document) {
  const still = reduced() || !io;
  // a fully masked photo counts as off screen and would never lazy-load: fetch those straight away
  root.querySelectorAll<HTMLImageElement>('[data-rv="mask"] img[loading="lazy"]').forEach((im) => (im.loading = 'eager'));
  root.querySelectorAll('[data-rv]').forEach((el) => {
    if (seen.has(el)) return;
    seen.add(el);
    if (still) show(el);
    else io!.observe(el);
  });
  inks = [...document.querySelectorAll('.ink-in')].map((el) => ({ el, ws: [...el.querySelectorAll<HTMLElement>('.w')] }));
  plx = [...document.querySelectorAll<HTMLElement>('[data-plx]')];
  tick();
}

/** The banner's scroll progress (--hp, 0 to 1) drives its zoom and fade: set while motion is allowed, and removed for visitors who ask for reduced motion. */
export function setHeroProgress(hero: HTMLElement, y: number, still: boolean) {
  if (still) hero.style.removeProperty('--hp');
  else hero.style.setProperty('--hp', clamp(y / (hero.offsetHeight || 1)).toFixed(3));
}

export function tick() {
  raf = 0;
  const y = window.scrollY;
  const vh = window.innerHeight;
  const hero = document.querySelector<HTMLElement>('.hero');
  if (hero) setHeroProgress(hero, y, reduced());
  if (reduced()) return;
  for (const { el, ws } of inks) {
    const r = el.getBoundingClientRect();
    if (r.bottom < -200 || r.top > vh + 200) continue;
    const p = clamp((vh * 0.88 - r.top) / (r.height + vh * 0.42));
    const n = Math.round(p * ws.length * 1.12);
    ws.forEach((w, i) => (i < n ? w.setAttribute('data-on', '') : w.removeAttribute('data-on')));
  }
  for (const el of plx) {
    const r = el.getBoundingClientRect();
    if (r.bottom < -100 || r.top > vh + 100) continue;
    const k = parseFloat(el.dataset.plx ?? '') || 0.08;
    el.style.transform = `translate3d(0, ${((r.top + r.height / 2 - vh / 2) * -k).toFixed(1)}px, 0)`;
  }
}

/** Starts the motion layer once, in the browser. */
export function startMotion() {
  if (started || typeof window === 'undefined') return;
  started = true;
  if ('IntersectionObserver' in window && !reduced()) {
    io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          show(e.target);
          io!.unobserve(e.target);
        }),
      { rootMargin: '0px 0px -7% 0px', threshold: 0.06 },
    );
  }
  // what is already on screen stays as the server drew it
  const vh = window.innerHeight;
  document.querySelectorAll('[data-rv]').forEach((el) => {
    if (el.getBoundingClientRect().top < vh) {
      seen.add(el);
      show(el);
    }
  });
  document.documentElement.classList.add('js');
  scan();
  // pages and lists drawn later (another page, Load more, a drawer) are picked up as they appear
  let pending = 0;
  new MutationObserver(() => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      scan();
    });
  }).observe(document.body, { childList: true, subtree: true });
  addEventListener('scroll', () => (raf ||= requestAnimationFrame(tick)), { passive: true });
  addEventListener('resize', () => tick());
}
