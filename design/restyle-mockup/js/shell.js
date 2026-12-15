/* Everything around the pages: announcement band, header, mega menu, search, menu and cart drawers, footer, product card. */
(() => {
  'use strict';
  const { D, $, $$, esc, money, icon, lines, seal, state, prod, cat, inCat, qtyOf, firstColour, colourOf, cover, price, priceHtml, search, on, cart, act, layers, toast, go, motion } = App;

  /* ---------- product card ---------- */
  const card = (p, { eager = false, d = 0 } = {}) => {
    const c = firstColour(p);
    const main = cover(p, c);
    const lifeShot = p.colours.flatMap((x) => x.life)[0];
    const second = lifeShot ?? c.photos[1] ?? p.colours.find((x) => x !== c && x.photos[0])?.photos[0];
    const x = price(p);
    const sizes = p.sizes.map((s) => ({ s, ok: (c.stock[s] ?? 0) > 0 }));
    return `<article class="pc${p.soldOut ? ' is-out' : ''}" data-rv style="--d:${d}ms">
      <a class="pc-media ph ph-tile r-45" href="#p-${p.slug}" data-act="to-product" data-slug="${p.slug}" aria-label="${esc(p.title)}">
        <img class="pack pc-a" src="${main}" alt="${esc(p.title)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async">
        ${second ? `<img class="${lifeShot ? '' : 'pack '}pc-b" src="${second}" alt="" loading="lazy" decoding="async">` : ''}
        <span class="pc-tags">${p.soldOut ? '<span class="tag tag-soft">Sold out</span>' : x.off ? `<span class="tag">−${x.off}%</span>` : ''}</span>
      </a>
      ${
        p.soldOut
          ? ''
          : `<div class="pc-quick" aria-label="Quick add, ${esc(c.name)}"><span class="pc-quick-l">Quick add</span><span class="pc-quick-s">${sizes.map((z) => `<button type="button" ${z.ok ? '' : 'disabled'} data-act="quick" data-slug="${p.slug}" data-colour="${esc(c.name)}" data-size="${esc(z.s)}" aria-label="Add size ${esc(z.s)}${z.ok ? '' : ', sold out'}">${esc(z.s)}</button>`).join('')}</span></div>`
      }
      <div class="pc-info">
        <p class="pc-cat">${esc(cat(p.cat).name)}</p>
        <h3 class="pc-title"><a href="#p-${p.slug}" data-act="to-product" data-slug="${p.slug}">${esc(p.title)}</a></h3>
        <div class="pc-row">${priceHtml(p)}${p.colours.length > 1 ? `<span class="pc-sw" aria-label="${p.colours.length} colours">${p.colours
          .slice(0, 5)
          .map((k) => `<i class="sw-s" style="background:${k.hex}" title="${esc(k.name)}"></i>`)
          .join('')}${p.colours.length > 5 ? `<em>+${p.colours.length - 5}</em>` : ''}</span>` : ''}</div>
      </div>
    </article>`;
  };
  const grid = (items, opts = {}) => `<div class="pgrid ${opts.cls ?? ''}">${items.map((p, i) => card(p, { eager: i < 4 && opts.eager, d: (i % 4) * 70 })).join('')}</div>`;

  // the photo of the card you clicked travels to the product page
  act('to-product', (el) => {
    $$('[style*="view-transition-name"]').forEach((x) => (x.style.viewTransitionName = ''));
    const img = el.closest('.pc')?.querySelector('.pc-a');
    if (img) img.style.viewTransitionName = 'pimg';
  });
  act('quick', (el) => {
    cart.add(el.dataset.slug, el.dataset.colour, el.dataset.size, 1);
    openCart();
  });

  /* ---------- top: announcement band + header ---------- */
  const notes = () => [D.store.topBar, 'Cash on delivery on every order', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon', ...(state.sale ? ['Sale · up to 20% off jackets'] : [])];
  const band = () => {
    const row = notes()
      .map((t) => `<span>${esc(t)}</span><i></i>`)
      .join('');
    return `<div class="band mq" role="note" aria-label="${esc(notes().join('. '))}"><div class="mq-track" aria-hidden="true">${row}</div><div class="mq-track" aria-hidden="true">${row}</div></div>`;
  };
  const header = () => `${band()}
  <header class="hdr" id="hdr">
    <div class="hdr-in wrap">
      <button class="icon-btn hdr-menu" data-act="menu-open" aria-label="Open menu">${icon('menu')}</button>
      <nav class="hdr-nav" aria-label="Main">
        <a class="nav-l ul" href="#home" data-nav="home">Home</a>
        <button class="nav-l" type="button" data-act="mega" aria-expanded="false" aria-controls="mega" data-nav="shop"><span class="ul">Shop</span>${icon('chev-d')}</button>
        <a class="nav-l ul" href="#sale" data-nav="sale">Sale &amp; deals</a>
        <a class="nav-l ul" href="#about" data-nav="about">About us</a>
      </nav>
      <a class="lock" href="#home"><span class="sr">Home: </span><span class="lock-name">Adlouni</span><span class="lock-sub" aria-hidden="true">Saida · 1977</span></a>
      <div class="hdr-act">
        <button class="icon-btn" data-act="search-open" aria-label="Search">${icon('search')}</button>
        <button class="icon-btn bag" data-act="cart-open" aria-label="Cart, ${cart.count()} items">${icon('bag')}<span class="bag-n" ${cart.count() ? '' : 'hidden'}>${cart.count()}</span></button>
      </div>
    </div>
    <div class="mega" id="mega" aria-label="Shop by category">
      <div class="wrap mega-in">
        <div class="mega-list">
          <p class="eyebrow">Shop by category</p>
          <ul>${D.categories.map((c, i) => `<li style="--i:${i}"><a href="#c-${c.slug}" data-prev="${i}"><span>${esc(c.name)}</span><sup class="sup">${c.count}</sup>${icon('arrow')}</a></li>`).join('')}</ul>
        </div>
        <div class="mega-side">
          <a class="lnk" href="#sale">Sale &amp; deals ${icon('arrow')}</a>
          <a class="lnk" href="#about">About us ${icon('arrow')}</a>
          <a class="lnk" href="#page-delivery">Delivery ${icon('arrow')}</a>
          <a class="lnk" href="#page-size-guide">Size guide ${icon('arrow')}</a>
        </div>
        <div class="mega-prev">
          <div class="ph r-45">${D.categories.map((c, i) => `<img class="${c.life ? '' : 'pack '}${i ? '' : 'on'}" data-i="${i}" src="${c.life ?? c.cover}" alt="" loading="lazy">`).join('')}</div>
          <p class="mega-blurb">${esc(D.categories[0].blurb)}</p>
        </div>
      </div>
    </div>
  </header>`;

  const mega = {
    t: 0,
    set(open) {
      const h = $('#hdr');
      if (!h) return;
      h.classList.toggle('mega-open', open);
      $('[data-act="mega"]', h).setAttribute('aria-expanded', String(open));
    },
    later(open) {
      clearTimeout(this.t);
      this.t = setTimeout(() => this.set(open), open ? 90 : 220);
    },
  };
  act('mega', () => mega.set(!$('#hdr').classList.contains('mega-open')));
  function wireHeader() {
    const h = $('#hdr');
    const hover = matchMedia('(hover: hover)').matches;
    if (hover) {
      $('[data-act="mega"]', h).addEventListener('pointerenter', () => mega.later(true));
      $('.hdr-nav', h).addEventListener('pointerleave', (e) => !e.relatedTarget?.closest?.('.mega') && mega.later(false));
      $('.mega', h).addEventListener('pointerenter', () => mega.later(true));
      $('.mega', h).addEventListener('pointerleave', () => mega.later(false));
    }
    $$('.mega-list a', h).forEach((a) => {
      const show = () => {
        const i = a.dataset.prev;
        $$('.mega-prev img', h).forEach((im) => im.classList.toggle('on', im.dataset.i === i));
        $('.mega-blurb', h).textContent = D.categories[i].blurb;
      };
      a.addEventListener('pointerenter', show);
      a.addEventListener('focus', show);
    });
    document.addEventListener('keydown', (e) => e.key === 'Escape' && mega.set(false));
    document.addEventListener('pointerdown', (e) => !e.target.closest('#hdr') && mega.set(false));
  }

  /* ---------- search overlay ---------- */
  const row = (p) => `<a class="srow" href="#p-${p.slug}"><span class="ph ph-tile r-45"><img class="pack" src="${cover(p)}" alt="" loading="lazy"></span><span class="srow-t"><em>${esc(cat(p.cat).name)}</em>${esc(p.title)}</span>${priceHtml(p)}</a>`;
  function openSearch() {
    const panel = layers.open(
      'search',
      `<div class="srch wrap">
        <div class="srch-top"><p class="eyebrow">Search the store</p><button class="icon-btn" data-act="layer-close" aria-label="Close search">${icon('close')}</button></div>
        <form class="srch-form" role="search"><label class="sr" for="q">Search products</label>${icon('search')}<input id="q" type="search" autocomplete="off" autofocus placeholder="Jackets, hoodies, a colour…" value="${esc(state.query)}"><button class="btn btn-sm" type="submit">Search</button></form>
        <div class="srch-body"></div>
      </div>`,
      { side: 'top', label: 'Search' },
    );
    const body = $('.srch-body', panel);
    const input = $('#q', panel);
    const draw = () => {
      const q = input.value;
      const hits = search(q);
      body.innerHTML =
        q.trim().length < 2
          ? `<div class="srch-idle"><div><p class="label">Categories</p><div class="srch-chips">${D.categories.map((c) => `<a class="chip" href="#c-${c.slug}">${esc(c.name)} <span class="muted num">${c.count}</span></a>`).join('')}</div></div><div><p class="label">Featured now</p><div class="srch-rows">${D.products.filter((p) => p.featured).slice(0, 4).map(row).join('')}</div></div></div>`
          : hits.length
            ? `<p class="label">${hits.length} ${hits.length === 1 ? 'piece' : 'pieces'} for “${esc(q.trim())}”</p><div class="srch-rows">${hits.slice(0, 6).map(row).join('')}</div>${hits.length > 6 ? `<button class="lnk" type="button" data-act="search-all">See all ${hits.length} results ${icon('arrow')}</button>` : ''}`
            : `<div class="srch-none"><p class="d4">Nothing matches “${esc(q.trim())}”.</p><p class="muted">Try a category or a colour, such as “navy” or “quarter-zip”.</p></div>`;
    };
    const all = () => {
      state.query = input.value.trim();
      if (state.query.length < 2) return;
      layers.close(true);
      go('search');
    };
    input.addEventListener('input', draw);
    $('form', panel).addEventListener('submit', (e) => (e.preventDefault(), all()));
    act('search-all', all);
    draw();
  }
  act('search-open', openSearch);

  /* ---------- menu drawer (phone and tablet) ---------- */
  function openMenu() {
    layers.open(
      'menu',
      `<div class="drw">
        <div class="drw-top"><span class="lock lock-s"><span class="lock-name">Adlouni</span><span class="lock-sub">Saida · 1977</span></span><button class="icon-btn" data-act="layer-close" aria-label="Close menu" autofocus>${icon('close')}</button></div>
        <nav class="mnu" aria-label="Menu">
          <a class="mnu-big" style="--i:0" href="#home">Home</a>
          <p class="eyebrow" style="--i:1">Shop</p>
          ${D.categories.map((c, i) => `<a class="mnu-big" style="--i:${i + 2}" href="#c-${c.slug}">${esc(c.name)}<sup class="sup">${c.count}</sup></a>`).join('')}
          <a class="mnu-big" style="--i:9" href="#sale">Sale &amp; deals</a>
          <a class="mnu-big" style="--i:10" href="#about">About us</a>
        </nav>
        <div class="mnu-foot">${D.pages.slice(0, 5).map((p) => `<a class="ul" href="#page-${p.slug}">${esc(p.title)}</a>`).join('')}</div>
      </div>`,
      { side: 'left', label: 'Menu' },
    );
  }
  act('menu-open', openMenu);

  /* ---------- cart drawer ---------- */
  const cartLine = (l) => {
    const p = prod(l.slug);
    const c = colourOf(p, l.colour);
    const x = price(p);
    const max = cart.max(l);
    return `<li class="cl"><a class="ph ph-tile r-45" href="#p-${p.slug}"><img class="pack" src="${cover(p, c)}" alt=""></a>
      <div class="cl-b"><div class="cl-h"><a class="cl-t" href="#p-${p.slug}">${esc(p.title)}</a><span class="price num"><span>${money(x.now * l.qty)}</span></span></div>
      <p class="muted cl-v"><i class="sw-s" style="background:${c.hex}"></i>${esc(l.colour)} · Size ${esc(l.size)}</p>
      <div class="cl-f"><span class="qty qty-s" role="group" aria-label="Quantity"><button type="button" data-act="line-qty" data-key="${esc(cart.key(l))}" data-q="${l.qty - 1}" aria-label="One less">${icon('minus')}</button><output>${l.qty}</output><button type="button" data-act="line-qty" data-key="${esc(cart.key(l))}" data-q="${l.qty + 1}" ${l.qty >= max ? 'disabled' : ''} aria-label="One more">${icon('plus')}</button></span>
      <button type="button" class="cl-x ul" data-act="line-qty" data-key="${esc(cart.key(l))}" data-q="0">Remove</button></div>${l.qty >= max ? `<p class="cl-n">Only ${max} left in this size</p>` : ''}</div></li>`;
  };
  const totals = (fee = null) => {
    const sub = cart.subtotal();
    const sav = cart.savings();
    return `<dl class="tot">${sav ? `<div><dt>Sale savings</dt><dd class="num">−${money(sav)}</dd></div>` : ''}<div><dt>Subtotal</dt><dd class="num">${money(sub)}</dd></div><div><dt>Delivery</dt><dd class="num">${fee === null ? 'By region, at checkout' : money(fee)}</dd></div><div class="tot-sum"><dt>Total</dt><dd class="num">${money(sub + (fee ?? 0))}</dd></div></dl>`;
  };
  const cartBody = () =>
    cart.lines.length
      ? `<ul class="cls">${cart.lines.map(cartLine).join('')}</ul>`
      : `<div class="drw-empty">${icon('bag')}<p class="d4">Your cart is empty</p><p class="muted">Find something you love, then come back here.</p><a class="btn btn-out" href="#c-jackets">Shop jackets</a></div>`;
  const cartFoot = () =>
    cart.lines.length
      ? `<form class="code" data-code><label class="sr" for="code">Promo code</label><input class="input" id="code" placeholder="Promo code" autocomplete="off"><button class="btn btn-out btn-sm" type="submit">Apply</button><p class="code-msg" role="status"></p></form>${totals()}<a class="btn btn-lg btn-block" href="#checkout">Checkout ${icon('arrow', 'arr')}</a><p class="drw-note">${icon('cash')} Cash on delivery · no account needed</p>`
      : '';
  function openCart() {
    const had = layers.cur?.name === 'cart';
    if (!had)
      layers.open('cart', `<div class="drw"><div class="drw-top"><p class="d4">Your cart <span class="sup num" data-cart-n></span></p><button class="icon-btn" data-act="layer-close" aria-label="Close cart" autofocus>${icon('close')}</button></div><div class="drw-body" data-cart-body></div><div class="drw-foot" data-cart-foot></div></div>`, { side: 'right', label: 'Your cart' });
    drawCart();
  }
  function drawCart() {
    const panel = layers.cur?.name === 'cart' ? layers.panel() : null;
    if (!panel) return;
    $('[data-cart-body]', panel).innerHTML = cartBody();
    $('[data-cart-foot]', panel).innerHTML = cartFoot();
    $('[data-cart-n]', panel).textContent = cart.count() || '';
  }
  act('cart-open', openCart);
  act('line-qty', (el) => cart.set(el.dataset.key, Number(el.dataset.q)));
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-code]');
    if (!f) return;
    e.preventDefault();
    const v = $('input', f).value.trim();
    $('.code-msg', f).textContent = v ? `“${v}” is not a valid code.` : 'Enter a code first.';
    f.classList.add('is-bad');
  });
  on('cart', () => {
    const n = cart.count();
    const b = $('.bag');
    if (b) {
      b.setAttribute('aria-label', `Cart, ${n} ${n === 1 ? 'item' : 'items'}`);
      const s = $('.bag-n', b);
      s.textContent = n;
      s.hidden = !n;
      s.classList.remove('bump');
      void s.offsetWidth;
      s.classList.add('bump');
    }
    drawCart();
  });

  /* ---------- footer ---------- */
  const footer = () => `<footer class="ftr on-dark">
    <div class="wrap ftr-top">
      <div class="ftr-brand">${seal(112)}<p class="d3">Dressing Saida’s families <em>since 1977.</em></p><p class="lead">From the eldest to the youngest. Cash on delivery on every order, no account needed.</p></div>
      <nav class="ftr-col" aria-label="Shop"><p class="label">Shop</p>${D.categories.map((c) => `<a class="ul" href="#c-${c.slug}">${esc(c.name)}</a>`).join('')}<a class="ul" href="#sale">Sale &amp; deals</a></nav>
      <nav class="ftr-col" aria-label="Help"><p class="label">Help</p><a class="ul" href="#about">About us</a>${D.pages.map((p) => `<a class="ul" href="#page-${p.slug}">${esc(p.title)}</a>`).join('')}</nav>
      <div class="ftr-col"><p class="label">Talk to us</p><span class="ftr-i">${icon('mail')}${esc(D.store.email)}</span><span class="ftr-i">${icon('truck')}Delivery across Lebanon</span><span class="ftr-i">${icon('cash')}Cash on delivery</span><span class="ftr-i">${icon('pin')}Three branches</span></div>
    </div>
    <div class="ftr-word" aria-hidden="true"><span>Adlouni</span></div>
    <div class="wrap ftr-base"><span>© 2026 ${esc(D.store.name)}</span><span>Saida · Lebanon</span><a class="ul" href="#styleguide">Style guide</a></div>
  </footer>`;

  /* ---------- mockup guide: a reviewer's shortcut list, not part of the store ---------- */
  const guide = () => `<div class="guide" id="guide">
    <button class="guide-b" type="button" data-act="guide" aria-expanded="false" aria-controls="guide-p">${icon('expand')}<span>Mockup guide</span></button>
    <div class="guide-p" id="guide-p" hidden>
      <p class="label">Screens</p>
      <a href="#home">Home</a><a href="#c-jackets">Category</a><a href="#p-prada-woolen-sweatshirt">Product</a><button type="button" data-act="search-open">Search</button><button type="button" data-act="cart-open">Cart drawer</button><a href="#checkout">Checkout</a><a href="#order">Order placed</a><a href="#about">About us</a><a href="#page-faqs">Info page</a><a href="#sale">Sale &amp; deals</a><a href="#lost">Page not found</a><a href="#styleguide">Style guide</a>
      <p class="label">States</p>
      <label class="guide-t"><input type="checkbox" data-sale ${state.sale ? 'checked' : ''}><span>Preview a sale (example: 20% off jackets)</span></label>
      <button type="button" data-act="guide-fill">Put three pieces in the cart</button>
    </div>
  </div>`;
  act('guide', (el) => {
    const p = $('#guide-p');
    p.hidden = !p.hidden;
    el.setAttribute('aria-expanded', String(!p.hidden));
  });
  act('guide-fill', () => {
    cart.clear();
    App.sampleLines().forEach((l) => cart.add(l.slug, l.colour, l.size, 1));
    toast('Three pieces added to the cart');
  });
  document.addEventListener('change', (e) => {
    if (!e.target.matches('[data-sale]')) return;
    state.sale = e.target.checked;
    $('.band').outerHTML = band();
    App.emit('cart');
    App.render();
  });
  document.addEventListener('click', (e) => {
    const g = $('#guide-p');
    if (g && !g.hidden && (!e.target.closest('#guide') || e.target.closest('#guide-p a, #guide-p button'))) {
      g.hidden = true;
      $('.guide-b').setAttribute('aria-expanded', 'false');
    }
  });

  function mountShell() {
    $('#shell-top').innerHTML = header();
    $('#shell-bottom').innerHTML = footer() + guide();
    wireHeader();
    motion.scan($('#shell-bottom'));
  }
  on('route', ({ page }) => {
    mega.set(false);
    const map = { home: 'home', list: 'shop', product: 'shop', sale: 'sale', about: 'about' };
    $$('[data-nav]').forEach((a) => (a.dataset.nav === map[page] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    $('#hdr')?.classList.remove('is-away');
  });

  /* three real pieces in sizes that are in stock, for the sample cart and the sample order */
  const sampleLines = () =>
    [['wool-overcoat', 'Black'], ['prada-woolen-sweatshirt', 'Blue'], ['boss-drawstring-chinos', 'Beige']].map(([slug, colour]) => {
      const c = colourOf(prod(slug), colour);
      return { slug, colour, size: prod(slug).sizes.find((z) => (c.stock[z] ?? 0) > 0), qty: 1 };
    });

  Object.assign(App, { card, grid, row, totals, openCart, openSearch, mountShell, sampleLines });
})();
