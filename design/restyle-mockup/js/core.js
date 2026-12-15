/* Core of the prototype: helpers, catalogue lookups, cart, routing, layers and motion. No libraries. */
(() => {
  'use strict';
  const D = window.ADL;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const money = (c) => '$' + (c % 100 ? (c / 100).toFixed(2) : String(c / 100));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- icons ---------- */
  const P = {
    bag: 'M6 7h12l-1 13H7L6 7Zm3 0V6a3 3 0 0 1 6 0v1',
    search: 'm21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z',
    menu: 'M3 8h18M3 16h18',
    close: 'M6 6l12 12M18 6 6 18',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    'arrow-l': 'M20 12H4m6-6-6 6 6 6',
    'arrow-d': 'M12 4v16m-6-6 6 6 6-6',
    'chev-d': 'm6 9 6 6 6-6',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    check: 'm5 12 5 5L20 7',
    filter: 'M4 7h16M7 12h10M10 17h4',
    ruler: 'M3 17 17 3l4 4L7 21l-4-4Zm4-4 2 2m2-6 2 2m2-6 2 2',
    trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
    truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
    cash: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6 10v4m12-4v4',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
    swap: 'M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4',
    mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
    pin: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
    play: 'M8 5.5v13l11-6.5-11-6.5Z',
    pause: 'M8 5v14M16 5v14',
    sound: 'M4 10v4h3l5 4V6L7 10H4Zm12-1a4 4 0 0 1 0 6m2.5-9a8 8 0 0 1 0 12',
    mute: 'M4 10v4h3l5 4V6L7 10H4Zm12 0 5 4m0-4-5 4',
    g2: 'M4 4h7v16H4zM13 4h7v16h-7z',
    g3: 'M3 4h4.5v16H3zM9.75 4h4.5v16h-4.5zM16.5 4H21v16h-4.5z',
    g4: 'M3 4h3v16H3zM8 4h3v16H8zM13 4h3v16h-3zM18 4h3v16h-3z',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  };
  const icon = (n, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${P[n]}"/></svg>`;

  /* heading lines that rise out of a mask: lines('Dressed by', '<em>family.</em>') */
  const lines = (...ls) => ls.map((l, i) => `<span class="ln" style="--i:${i}"><span>${l}</span></span>`).join('');
  const seal = (size = 132) => `<span class="seal" style="--seal:${size}px" aria-hidden="true"><svg class="ring" viewBox="0 0 100 100"><defs><path id="sealp" d="M50 50m-42 0a42 42 0 1 1 84 0a42 42 0 1 1-84 0"/></defs><text font-family="Jost, sans-serif" font-size="7.6" font-weight="500" fill="currentColor"><textPath href="#sealp" textLength="262" lengthAdjust="spacing">DRESSED BY ADLOUNI · SAIDA · SINCE 1977 ·&#160;</textPath></text></svg><span class="a">A</span></span>`;

  /* ---------- catalogue ---------- */
  const state = { sale: false, query: '', order: null, grid: 0 };
  const prod = (slug) => D.products.find((p) => p.slug === slug);
  const cat = (slug) => D.categories.find((c) => c.slug === slug);
  const inCat = (slug) => D.products.filter((p) => p.cat === slug);
  const qtyOf = (c) => Object.values(c.stock).reduce((a, b) => a + b, 0);
  const firstColour = (p) => p.colours.find((c) => qtyOf(c) > 0 && c.photos.length) ?? p.colours.find((c) => c.photos.length) ?? p.colours[0];
  const colourOf = (p, name) => p.colours.find((c) => c.name === name) ?? firstColour(p);
  const cover = (p, c = firstColour(p)) => c.photos[0] ?? firstColour(p).photos[0];
  /* the "Preview a sale" switch in the mockup guide marks jackets 20% off, as an example of the sale state */
  const price = (p) => (state.sale && p.cat === 'jackets' && !p.soldOut ? { now: Math.round(p.price * 0.8), was: p.price, off: 20 } : { now: p.price, was: null, off: 0 });
  const priceHtml = (p, cls = '') => {
    const x = price(p);
    return `<span class="price ${cls}"><span>${money(x.now)}</span>${x.was ? `<s><span class="sr">was </span>${money(x.was)}</s>` : ''}</span>`;
  };
  const search = (q) => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return D.products.filter((p) => (p.title + ' ' + cat(p.cat).name + ' ' + p.colours.map((c) => c.name).join(' ')).toLowerCase().includes(t));
  };

  /* ---------- small event bus + stored cart ---------- */
  const subs = {};
  const on = (name, fn) => ((subs[name] ??= []).push(fn), fn);
  const emit = (name, data) => (subs[name] ?? []).forEach((fn) => fn(data));
  const load = (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  };
  const save = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* storage may be unavailable: the cart then lasts for this visit only */
    }
  };
  const cart = {
    lines: load('adl-cart', []).filter((l) => prod(l.slug)),
    key: (l) => `${l.slug}|${l.colour}|${l.size}`,
    max(l) {
      return colourOf(prod(l.slug), l.colour).stock[l.size] ?? 0;
    },
    add(slug, colour, size, qty = 1) {
      const l = { slug, colour, size, qty };
      const had = this.lines.find((x) => this.key(x) === this.key(l));
      if (had) had.qty = Math.min(this.max(had), had.qty + qty);
      else this.lines.push(l);
      this.changed();
    },
    set(key, qty) {
      const l = this.lines.find((x) => this.key(x) === key);
      if (!l) return;
      if (qty <= 0) this.lines = this.lines.filter((x) => x !== l);
      else l.qty = Math.min(this.max(l), qty);
      this.changed();
    },
    clear() {
      this.lines = [];
      this.changed();
    },
    count() {
      return this.lines.reduce((n, l) => n + l.qty, 0);
    },
    subtotal() {
      return this.lines.reduce((n, l) => n + price(prod(l.slug)).now * l.qty, 0);
    },
    savings() {
      return this.lines.reduce((n, l) => n + (prod(l.slug).price - price(prod(l.slug)).now) * l.qty, 0);
    },
    changed() {
      save('adl-cart', this.lines);
      emit('cart');
    },
  };

  /* ---------- actions: any element with data-act="name" ---------- */
  const acts = {};
  const act = (name, fn) => (acts[name] = fn);
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = acts[el.dataset.act];
    if (fn) fn(el, e);
  });

  /* ---------- layers: drawers and overlays with focus kept inside ---------- */
  const layers = {
    cur: null,
    open(name, html, { side = 'right', label = '' } = {}) {
      if (this.cur) this.close(true);
      const host = $('#layers');
      host.innerHTML = `<div class="lay lay-${side}" data-layer="${name}"><button class="lay-veil" data-act="layer-close" aria-label="Close" tabindex="-1"></button><div class="lay-panel" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div></div>`;
      const lay = host.firstElementChild;
      this.cur = { name, lay, back: document.activeElement };
      document.body.classList.add('is-locked');
      requestAnimationFrame(() => requestAnimationFrame(() => lay.classList.add('open')));
      const first = $('[autofocus]', lay) ?? $('.lay-panel', lay);
      setTimeout(() => first.focus({ preventScroll: true }), 60);
      emit('layer', name);
      return $('.lay-panel', lay);
    },
    panel() {
      return this.cur ? $('.lay-panel', this.cur.lay) : null;
    },
    close(now) {
      const c = this.cur;
      if (!c) return;
      this.cur = null;
      document.body.classList.remove('is-locked');
      c.lay.classList.remove('open');
      const done = () => c.lay.remove();
      if (now === true || reduced()) done();
      else setTimeout(done, 520);
      if (now !== true && c.back?.isConnected) c.back.focus({ preventScroll: true });
      emit('layer', null);
    },
  };
  act('layer-close', () => layers.close());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && layers.cur) layers.close();
    if (e.key === 'Tab' && layers.cur) {
      const f = $$('a[href], button:not([disabled]), input, select, textarea, [tabindex="0"]', layers.panel()).filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const [a, z] = [f[0], f[f.length - 1]];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === layers.panel())) (e.preventDefault(), z.focus());
      else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus());
    }
  });

  /* a short message at the foot of the screen */
  let toastT;
  const toast = (msg) => {
    let t = $('#toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.className = 'toast';
      t.setAttribute('role', 'status');
      document.body.append(t);
    }
    t.textContent = msg;
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2600);
  };

  /* ---------- motion ---------- */
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))), { rootMargin: '0px 0px -7% 0px', threshold: 0.06 }) : null;
  const motion = {
    inks: [],
    plx: [],
    scan(root = document) {
      // a fully masked photo counts as off screen, so it would never be lazy-loaded: fetch those straight away
      $$('[data-rv="mask"] img[loading="lazy"]', root).forEach((im) => (im.loading = 'eager'));
      $$('[data-rv]', root).forEach((el) => (io && !reduced() ? io.observe(el) : el.classList.add('in')));
      // text that takes its ink as you scroll: wrap every word once
      $$('.ink-in:not([data-ready])', root).forEach((el) => {
        el.dataset.ready = '1';
        const walk = (node) => {
          for (const n of [...node.childNodes]) {
            if (n.nodeType === 3) {
              const f = document.createDocumentFragment();
              n.textContent.split(/(\s+)/).forEach((part) => {
                if (!part.trim()) return f.append(part);
                const s = document.createElement('span');
                s.className = 'w';
                s.textContent = part;
                f.append(s);
              });
              n.replaceWith(f);
            } else if (n.classList?.contains('pill')) n.classList.add('w');
            else walk(n);
          }
        };
        walk(el);
      });
      this.inks = $$('.ink-in').map((el) => ({ el, ws: $$('.w', el) }));
      this.plx = $$('[data-plx]');
      $$('.rail[data-rail]', root).forEach((r) => this.rail(r));
      this.tick();
    },
    rail(r) {
      const id = r.dataset.rail;
      const bar = $(`[data-rail-bar="${id}"] > i`);
      const prev = $(`[data-rail-prev="${id}"]`);
      const next = $(`[data-rail-next="${id}"]`);
      const upd = () => {
        const { scrollLeft: x, scrollWidth: w, clientWidth: cw } = r;
        if (bar) {
          bar.style.width = `${clamp(cw / w) * 100}%`;
          bar.style.transform = `translateX(${(x / cw) * 100}%)`;
        }
        if (prev) prev.disabled = x < 4;
        if (next) next.disabled = x > w - cw - 4;
      };
      const by = (dir) => r.scrollBy({ left: dir * r.clientWidth * 0.82, behavior: reduced() ? 'auto' : 'smooth' });
      r.addEventListener('scroll', upd, { passive: true });
      prev?.addEventListener('click', () => by(-1));
      next?.addEventListener('click', () => by(1));
      r.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') (e.preventDefault(), by(1));
        if (e.key === 'ArrowLeft') (e.preventDefault(), by(-1));
      });
      upd();
    },
    y: 0,
    tick() {
      const y = scrollY;
      const vh = innerHeight;
      const hdr = $('#hdr');
      if (hdr) {
        hdr.classList.toggle('is-scrolled', y > 24);
        const down = y > this.y;
        if (Math.abs(y - this.y) > 6) hdr.classList.toggle('is-away', down && y > 520 && !layers.cur && !hdr.classList.contains('mega-open'));
        document.body.classList.toggle('hdr-away', hdr.classList.contains('is-away'));
      }
      this.y = y;
      const hero = $('.hero');
      if (hero) hero.style.setProperty('--hp', clamp(y / (hero.offsetHeight || 1)).toFixed(3));
      if (reduced()) return;
      for (const { el, ws } of this.inks) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > vh + 200) continue;
        const p = clamp((vh * 0.88 - r.top) / (r.height + vh * 0.42));
        const n = Math.round(p * ws.length * 1.12);
        ws.forEach((w, i) => w.classList.toggle('on', i < n));
      }
      for (const el of this.plx) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -100 || r.top > vh + 100) continue;
        const k = parseFloat(el.dataset.plx) || 0.08;
        el.style.transform = `translate3d(0, ${((r.top + r.height / 2 - vh / 2) * -k).toFixed(1)}px, 0)`;
      }
    },
  };
  let raf = 0;
  addEventListener('scroll', () => (raf ||= requestAnimationFrame(() => ((raf = 0), motion.tick()))), { passive: true });
  addEventListener('resize', () => motion.tick());

  /* ---------- routing on plain hash names (#home, #c-jackets, #p-wool-overcoat, …) ---------- */
  const pages = [];
  const page = (def) => pages.push(def);
  const nameNow = () => decodeURIComponent(location.hash.replace(/^#/, '')) || 'home';
  const go = (name) => {
    if (nameNow() === name) render();
    else location.hash = name;
  };
  let first = true;
  function render() {
    const name = nameNow();
    if (name === 'main' || name === 'top') return;
    let def, params;
    for (const d of pages) {
      const m = d.match?.(name);
      if (m) {
        def = d;
        params = m;
        break;
      }
    }
    if (!def) {
      def = pages.find((d) => d.fallback);
      params = {};
    }
    const main = $('#main');
    const swap = () => {
      layers.close(true);
      document.body.dataset.page = def.name;
      main.innerHTML = def.html(params);
      scrollTo({ top: 0, behavior: 'instant' });
      def.mount?.(main, params);
      document.title = `${def.title?.(params) ?? 'Adlouni Stores'} · Adlouni Stores prototype`;
      emit('route', { name, page: def.name });
      motion.scan(main);
    };
    if (first || reduced() || !document.startViewTransition) {
      swap();
      if (!first) {
        main.classList.remove('enter');
        void main.offsetWidth;
        main.classList.add('enter');
      }
    } else document.startViewTransition(swap);
    first = false;
  }
  addEventListener('hashchange', render);
  act('skip', (el, e) => (e.preventDefault(), $('#main').focus()));

  window.App = { D, $, $$, esc, money, clamp, reduced, icon, lines, seal, state, prod, cat, inCat, qtyOf, firstColour, colourOf, cover, price, priceHtml, search, on, emit, cart, act, layers, toast, motion, page, go, render, nameNow };
})();
