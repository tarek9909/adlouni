/* Shopping screens: the buy box (colour, size, add), category and sale lists with filters, product page, search results. */
(() => {
  'use strict';
  const { D, $, $$, esc, money, icon, lines, state, prod, cat, inCat, qtyOf, firstColour, colourOf, cover, price, priceHtml, search, cart, act, layers, page, go, motion } = App;

  /* ---------- buy box: used on the product page and for the piece of the week ---------- */
  function mountBuyBox(host) {
    const p = prod(host.dataset.bb);
    const full = host.hasAttribute('data-bb-full');
    const dark = !!host.closest('.on-dark');
    const st = { colour: colourOf(p, host.dataset.bbColour ?? firstColour(p).name).name, size: null, qty: 1, need: false, added: false };
    const col = () => colourOf(p, st.colour);
    const left = (s) => col().stock[s] ?? 0;
    const draw = () => {
      const x = price(p);
      const note = p.soldOut ? 'Sold out in every size' : st.need ? 'Choose your size first.' : st.size ? (left(st.size) <= 2 ? `Only ${left(st.size)} left in this size` : 'In stock · cash on delivery') : `${p.sizes.filter((s) => left(s) > 0).length} of ${p.sizes.length} sizes in stock in ${st.colour}`;
      host.innerHTML = `<div class="bb">
        <div class="bb-price">${priceHtml(p, 'bb-p')}${x.off ? `<span class="tag ${dark ? 'tag-soft' : ''}">−${x.off}% · example sale</span>` : ''}${p.soldOut ? '<span class="tag tag-soft">Sold out</span>' : ''}</div>
        <div class="bb-f"><p class="bb-l"><span class="label">Colour</span><span class="bb-v">${esc(st.colour)}</span></p>
          <div class="bb-sws" role="radiogroup" aria-label="Colour">${p.colours.map((c) => `<button type="button" class="sw${qtyOf(c) ? '' : ' is-out'}" role="radio" aria-checked="${c.name === st.colour}" aria-label="${esc(c.name)}${qtyOf(c) ? '' : ', sold out'}" title="${esc(c.name)}" data-colour="${esc(c.name)}" style="background:${c.hex}"></button>`).join('')}</div></div>
        <div class="bb-f"><p class="bb-l"><span class="label">Size</span><button type="button" class="bb-guide ul" data-act="size-guide" data-slug="${p.slug}">${icon('ruler')}Size guide</button></p>
          <div class="sizes" role="radiogroup" aria-label="Size">${p.sizes.map((s) => `<button type="button" class="size${left(s) ? '' : ' is-out'}" role="radio" aria-checked="${s === st.size}" aria-disabled="${!left(s)}" aria-label="${esc(s)}${left(s) ? '' : ', sold out'}" data-size="${esc(s)}">${esc(s)}</button>`).join('')}</div>
          <p class="bb-note${st.need ? ' is-need' : ''}" aria-live="polite">${note}</p></div>
        <div class="bb-buy">${full ? `<span class="qty" role="group" aria-label="Quantity"><button type="button" data-q="-1" ${st.qty <= 1 ? 'disabled' : ''} aria-label="One less">${icon('minus')}</button><output>${st.qty}</output><button type="button" data-q="1" ${!st.size || st.qty >= left(st.size) ? 'disabled' : ''} aria-label="One more">${icon('plus')}</button></span>` : ''}
          <button type="button" class="btn btn-lg ${dark ? 'btn-light' : ''} bb-add${st.added ? ' is-added' : ''}" ${p.soldOut ? 'disabled' : ''} data-add>${p.soldOut ? 'Sold out' : st.added ? `${icon('check')} Added to cart` : st.size ? `Add to cart · ${money(x.now * st.qty)}` : 'Choose a size'}</button></div>
      </div>`;
    };
    host.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t || !host.contains(t)) return;
      if (t.dataset.colour) {
        st.colour = t.dataset.colour;
        if (st.size && !left(st.size)) st.size = null;
        st.qty = 1;
        host.dispatchEvent(new CustomEvent('colour', { detail: col() }));
      } else if (t.dataset.size) {
        if (!left(t.dataset.size)) return;
        st.size = t.dataset.size;
        st.need = false;
        st.qty = 1;
      } else if (t.dataset.q) st.qty = Math.max(1, Math.min(left(st.size), st.qty + Number(t.dataset.q)));
      else if (t.hasAttribute('data-add')) {
        if (!st.size) {
          st.need = true;
          draw();
          $('.sizes', host).scrollIntoView({ block: 'center', behavior: 'smooth' });
          return;
        }
        cart.add(p.slug, st.colour, st.size, st.qty);
        st.added = true;
        draw();
        setTimeout(() => App.openCart(), 520);
        setTimeout(() => ((st.added = false), host.isConnected && draw()), 2200);
        return;
      } else return;
      draw();
      const keep = t.dataset.colour ? `[data-colour="${CSS.escape(t.dataset.colour)}"]` : t.dataset.size ? `[data-size="${CSS.escape(t.dataset.size)}"]` : null;
      if (keep) $(keep, host)?.focus({ preventScroll: true });
    });
    draw();
    host.dispatchEvent(new CustomEvent('ready', { detail: col() }));
    return { st, col };
  }
  function mountBuyBoxes(root) {
    $$('[data-bb]', root).forEach((host) => {
      // a photo panel beside the box that follows the chosen colour
      const media = host.closest('section')?.querySelector('[data-bb-media]');
      if (media) {
        const p = prod(host.dataset.bb);
        media.innerHTML = p.colours.map((c) => `<img class="${c.life[0] ? '' : 'pack '}" data-c="${esc(c.name)}" src="${c.life[0] ?? c.photos[0] ?? cover(p)}" alt="${esc(p.title)} in ${esc(c.name)}" loading="lazy">`).join('');
        const set = (e) => $$('img', media).forEach((im) => im.classList.toggle('on', im.dataset.c === e.detail.name));
        host.addEventListener('colour', set);
        host.addEventListener('ready', set);
      }
      mountBuyBox(host);
    });
  }

  /* ---------- size guide drawer ---------- */
  act('size-guide', (el) => {
    const p = prod(el.dataset.slug);
    const waist = /^\d+$/.test(p.sizes[0]);
    const cols = waist ? ['Waist', 'Hip', 'Inside leg'] : ['Chest', 'Length', 'Sleeve'];
    layers.open(
      'guide',
      `<div class="drw"><div class="drw-top"><p class="d4">Size guide</p><button class="icon-btn" data-act="layer-close" aria-label="Close size guide" autofocus>${icon('close')}</button></div>
      <div class="drw-body sg"><p class="muted">${esc(p.title)} · measurements in cm</p>
      <div class="sg-scroll"><table class="sg-t"><thead><tr><th>Size</th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${p.sizes.map((s) => `<tr><th>${esc(s)}</th>${cols.map(() => '<td>[cm]</td>').join('')}</tr>`).join('')}</tbody></table></div>
      <p class="sg-n">${icon('ruler')}<span>Each product shows its own size chart when one is available. This chart is filled in from the dashboard: the [cm] cells are placeholders.</span></p></div></div>`,
      { side: 'right', label: 'Size guide' },
    );
  });

  /* ---------- category and sale lists ---------- */
  const fresh = () => ({ sizes: new Set(), colours: new Set(), max: null, stock: false });
  const L = { key: '', f: fresh(), sort: 'featured', shown: 12 };
  const SORTS = [['featured', 'Featured first'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name: A to Z']];
  const baseList = (slug) => (slug === 'sale' ? D.products.filter((p) => price(p).was) : inCat(slug));
  const applyList = (base) => {
    const { f } = L;
    let out = base.filter((p) => (!f.stock || !p.soldOut) && (!f.sizes.size || p.colours.some((c) => [...f.sizes].some((s) => (c.stock[s] ?? 0) > 0))) && (!f.colours.size || p.colours.some((c) => f.colours.has(c.name))) && (f.max === null || price(p).now <= f.max));
    const by = { featured: (a, b) => b.featured - a.featured || a.soldOut - b.soldOut || a.id - b.id, 'price-asc': (a, b) => price(a).now - price(b).now, 'price-desc': (a, b) => price(b).now - price(a).now, name: (a, b) => a.title.localeCompare(b.title) };
    return out.sort(by[L.sort]);
  };
  const nFilters = () => L.f.sizes.size + L.f.colours.size + (L.f.max !== null) + L.f.stock;

  const listHtml = ({ slug }) => {
    const isSale = slug === 'sale';
    const c = isSale ? { name: 'Sale & deals', blurb: 'Selected pieces at a special price.', life: null } : cat(slug);
    if (L.key !== slug) Object.assign(L, { key: slug, f: fresh(), sort: 'featured', shown: 12 });
    const base = baseList(slug);
    const trio = base.slice(0, 3);
    return `<div class="list" data-list="${slug}">
      <section class="lhead"><div class="wrap lhead-in">
        <div class="lhead-t">
          <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><span aria-current="page">${esc(c.name)}</span></nav>
          <h1 class="d1" data-rv="lines">${lines(`${isSale ? 'Sale <em>&amp; deals</em>' : `<em>${esc(c.name)}</em>`}<sup class="sup num">${base.length}</sup>`)}</h1>
          <p class="lead" data-rv style="--d:150ms">${esc(c.blurb)}</p>
        </div>
        ${c.life ? `<div class="lhead-m ph" data-rv="mask"><img src="${c.life}" alt="" data-plx="0.04"></div>` : trio.length ? `<div class="lhead-m lhead-trio" data-rv="fade">${trio.map((p) => `<div class="ph ph-tile"><img class="pack" src="${cover(p)}" alt=""></div>`).join('')}</div>` : ''}
      </div>
      <div class="rail lcats" role="group" aria-label="Categories">${D.categories.map((k) => `<a class="lcat${k.slug === slug ? ' on' : ''}" href="#c-${k.slug}" ${k.slug === slug ? 'aria-current="page"' : ''}><span class="ph ph-tile"><img class="pack" src="${k.cover}" alt="" loading="lazy"></span><span>${esc(k.name)}</span><span class="muted num">${k.count}</span></a>`).join('')}<a class="lcat${isSale ? ' on' : ''}" href="#sale"><span class="ph lcat-s">%</span><span>Sale &amp; deals</span></a></div>
      </section>
      <div class="ltool"><div class="wrap ltool-in">
        <button type="button" class="chip" data-act="filters">${icon('filter')}Filters<span data-nf></span></button>
        <div class="lchips" data-chips></div>
        <span class="lcount muted num" data-count aria-live="polite"></span>
        <div class="lview" role="group" aria-label="Photos per row">${[2, 3, 4].map((n) => `<button type="button" class="icon-btn" data-act="grid-n" data-n="${n}" aria-label="${n} per row" aria-pressed="false">${icon('g' + n)}</button>`).join('')}</div>
        <label class="lsort"><span class="sr">Sort by</span><select class="select" data-sort>${SORTS.map(([v, l]) => `<option value="${v}" ${v === L.sort ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div></div>
      <div class="wrap lbody" data-body></div>
    </div>`;
  };

  function drawList(root = $('[data-list]')) {
    if (!root) return;
    const slug = root.dataset.list;
    const base = baseList(slug);
    const items = applyList(base);
    const body = $('[data-body]', root);
    const n = nFilters();
    $('[data-nf]', root).textContent = n ? ` (${n})` : '';
    $('[data-count]', root).textContent = `${items.length} ${items.length === 1 ? 'piece' : 'pieces'}`;
    const chips = [...[...L.f.sizes].map((s) => ['size', s, `Size ${s}`]), ...[...L.f.colours].map((c) => ['colour', c, c]), ...(L.f.max !== null ? [['max', '', `Up to ${money(L.f.max)}`]] : []), ...(L.f.stock ? [['stock', '', 'In stock']] : [])];
    $('[data-chips]', root).innerHTML = chips.map(([k, v, l]) => `<button type="button" class="chip is-on" data-act="unfilter" data-k="${k}" data-v="${esc(v)}" aria-label="Remove filter ${esc(l)}">${esc(l)}${icon('close')}</button>`).join('') + (chips.length ? `<button type="button" class="lclear ul" data-act="clear-filters">Clear all</button>` : '');
    $$('[data-act="grid-n"]', root).forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === (state.grid || 4))));
    if (!items.length) {
      const saleEmpty = slug === 'sale' && !base.length;
      body.innerHTML = `<div class="empty"><p class="d3">${saleEmpty ? 'No deals <em>right now</em>' : 'Nothing matches <em>yet</em>'}</p><p class="muted">${n ? 'Try removing a filter.' : saleEmpty ? 'New deals are added often. Check back soon.' : 'New pieces are on their way.'}</p>${n ? `<button type="button" class="btn btn-out" data-act="clear-filters">Clear filters</button>` : `<a class="btn btn-out" href="#home">Back to the shop</a>`}${saleEmpty ? `<p class="mock-note">Mockup note: switch on “Preview a sale” in the mockup guide (bottom left) to see this page with offers.</p>` : ''}</div>${saleEmpty ? `<div class="sec-h" style="margin-top:72px"><div><p class="eyebrow">Meanwhile</p><h2 class="d3">Featured <em>pieces</em></h2></div></div>${App.grid(D.products.filter((p) => p.featured).slice(0, 4))}` : ''}`;
    } else {
      const part = items.slice(0, L.shown);
      body.innerHTML = `${App.grid(part, { eager: true })}${items.length > L.shown ? `<div class="lmore"><p class="muted num">Showing ${part.length} of ${items.length}</p><div class="lmore-bar"><i style="width:${(part.length / items.length) * 100}%"></i></div><button type="button" class="btn btn-out" data-act="more">Load more</button></div>` : ''}`;
    }
    const g = $('.pgrid', body);
    if (g && state.grid) g.style.setProperty('--cols', state.grid);
    motion.scan(body);
  }
  act('more', () => ((L.shown += 12), drawList()));
  act('grid-n', (el) => ((state.grid = Number(el.dataset.n)), drawList()));
  act('clear-filters', () => ((L.f = fresh()), drawList(), drawFilters()));
  act('unfilter', (el) => {
    const { k, v } = el.dataset;
    if (k === 'size') L.f.sizes.delete(v);
    else if (k === 'colour') L.f.colours.delete(v);
    else if (k === 'max') L.f.max = null;
    else L.f.stock = false;
    drawList();
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-sort]')) ((L.sort = e.target.value), drawList());
    if (e.target.matches('[data-f-stock]')) ((L.f.stock = e.target.checked), drawList(), drawFilters());
  });
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-f-max]')) return;
    const v = Number(e.target.value);
    L.f.max = v >= Number(e.target.max) ? null : v;
    $('[data-f-maxl]').textContent = L.f.max === null ? 'Any price' : `Up to ${money(L.f.max)}`;
    drawList();
    $('[data-f-n]').textContent = applyList(baseList(L.key)).length;
  });

  function filtersHtml() {
    const base = baseList(L.key);
    const sizes = [...new Set(base.flatMap((p) => p.sizes))];
    const cols = [...new Map(base.flatMap((p) => p.colours).map((c) => [c.name, c.hex])).entries()];
    const prices = base.map((p) => price(p).now);
    const [lo, hi] = [Math.min(...prices), Math.max(...prices)];
    return `<div class="fl-g"><p class="label">Size</p><div class="fl-sizes">${sizes.map((s) => `<button type="button" class="size" aria-pressed="${L.f.sizes.has(s)}" aria-checked="${L.f.sizes.has(s)}" data-act="f-size" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>
      <div class="fl-g"><p class="label">Colour</p><div class="fl-cols">${cols.map(([n, hex]) => `<button type="button" class="fl-col${L.f.colours.has(n) ? ' on' : ''}" aria-pressed="${L.f.colours.has(n)}" data-act="f-colour" data-v="${esc(n)}"><i style="background:${hex}"></i>${esc(n)}</button>`).join('')}</div></div>
      ${hi > lo ? `<div class="fl-g"><p class="label">Price</p><input class="fl-range" type="range" min="${lo}" max="${hi}" step="100" value="${L.f.max ?? hi}" data-f-max aria-label="Highest price"><p class="fl-pr num"><span>${money(lo)}</span><span data-f-maxl>${L.f.max === null ? 'Any price' : `Up to ${money(L.f.max)}`}</span></p></div>` : ''}
      <div class="fl-g"><label class="fl-sw"><input type="checkbox" data-f-stock ${L.f.stock ? 'checked' : ''}><span class="fl-sw-t"></span><span>In stock only</span></label></div>`;
  }
  function drawFilters() {
    const b = layers.cur?.name === 'filters' ? $('[data-fl]', layers.panel()) : null;
    if (!b) return;
    b.innerHTML = filtersHtml();
    $('[data-f-n]', layers.panel()).textContent = applyList(baseList(L.key)).length;
  }
  act('filters', () => {
    layers.open('filters', `<div class="drw"><div class="drw-top"><p class="d4">Filters</p><button class="icon-btn" data-act="layer-close" aria-label="Close filters" autofocus>${icon('close')}</button></div><div class="drw-body fl" data-fl></div><div class="drw-foot fl-foot"><button type="button" class="btn btn-out" data-act="clear-filters">Clear</button><button type="button" class="btn" data-act="layer-close">Show <span data-f-n></span> pieces</button></div></div>`, { side: 'left', label: 'Filters' });
    drawFilters();
  });
  const toggle = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));
  act('f-size', (el) => (toggle(L.f.sizes, el.dataset.v), drawList(), drawFilters()));
  act('f-colour', (el) => (toggle(L.f.colours, el.dataset.v), drawList(), drawFilters()));

  page({ name: 'list', match: (n) => (n.startsWith('c-') && cat(n.slice(2)) ? { slug: n.slice(2) } : null), title: ({ slug }) => cat(slug).name, html: listHtml, mount: (root) => drawList($('[data-list]', root)) });
  page({ name: 'sale', match: (n) => (n === 'sale' ? { slug: 'sale' } : null), title: () => 'Sale & deals', html: listHtml, mount: (root) => drawList($('[data-list]', root)) });

  /* ---------- product ---------- */
  const shots = (p, c) => [...c.photos.map((src) => ({ src, pack: true, c: c.name })), ...c.life.map((src) => ({ src, pack: false, c: c.name })), ...p.colours.filter((k) => k !== c && (k.photos[0] || k.life[0])).map((k) => ({ src: k.photos[0] ?? k.life[0], pack: !!k.photos[0], c: k.name, other: true, hex: k.hex }))];
  const productHtml = ({ slug }) => {
    const p = prod(slug);
    const c = cat(p.cat);
    const related = inCat(p.cat).filter((x) => x !== p).sort((a, b) => a.soldOut - b.soldOut || b.featured - a.featured).slice(0, 4);
    const lifeAll = p.colours.flatMap((k) => k.life.map((src) => ({ src, name: k.name })));
    return `<div class="pp">
      <div class="wrap">
        <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><a class="ul" href="#c-${c.slug}">${esc(c.name)}</a><span>/</span><span aria-current="page">${esc(p.title)}</span></nav>
        <div class="pp-in">
          <div class="pp-gal" data-gal></div>
          <div class="pp-panel">
            <p class="eyebrow">${esc(c.name)}</p>
            <h1 class="d2 pp-title">${esc(p.title)}</h1>
            <p class="lead pp-desc">${esc(p.desc)}</p>
            <div data-bb="${p.slug}" data-bb-full></div>
            <ul class="pp-notes"><li>${icon('truck')}Delivery across Lebanon · pay cash on delivery</li><li>${icon('swap')}Wrong size? Exchanges are easy.</li><li>${icon('user')}No account needed: order with your name and phone.</li></ul>
            <div class="pp-acc">
              <details class="acc" open><summary>Description ${icon('plus')}</summary><div class="acc-body"><p>${esc(p.desc)}</p><p class="pp-spec">Colours: ${p.colours.map((k) => esc(k.name)).join(', ')}. Sizes: ${esc(p.sizes[0])} to ${esc(p.sizes[p.sizes.length - 1])}.</p></div></details>
              <details class="acc"><summary>Delivery ${icon('plus')}</summary><div class="acc-body"><p>${esc(D.pages[0].body)}</p></div></details>
              <details class="acc"><summary>Returns and exchanges ${icon('plus')}</summary><div class="acc-body"><p>Wrong size? We swap it. ${esc(D.pages[1].body)}</p></div></details>
            </div>
          </div>
        </div>
      </div>
      ${lifeAll.length ? `<section class="sec pp-life"><div class="wrap pp-life-in"><div class="pp-life-t"><p class="eyebrow" data-rv>On the body</p><h2 class="d2" data-rv="lines">${lines('Worn <em>well</em>')}</h2><p class="lead" data-rv>${esc(p.title)} in ${lifeAll.map((l) => esc(l.name)).filter((v, i, a) => a.indexOf(v) === i).join(', ')}.</p></div><div class="pp-life-g n${Math.min(lifeAll.length, 3)}">${lifeAll.slice(0, 3).map((l, i) => `<div class="ph r-45" data-rv="mask" style="--d:${i * 140}ms"><img src="${l.src}" alt="${esc(p.title)} in ${esc(l.name)}, worn" loading="lazy"></div>`).join('')}</div></div></section>` : ''}
      <section class="sec pp-rel"><div class="wrap"><div class="sec-h"><div><p class="eyebrow" data-rv>More ${esc(c.name.toLowerCase())}</p><h2 class="d2" data-rv="lines">${lines('You may also <em>like</em>')}</h2></div><div class="sec-h-r" data-rv><a class="lnk" href="#c-${c.slug}">View all ${c.count} ${icon('arrow')}</a></div></div>${App.grid(related)}</div></section>
      <div class="pp-bar"><div class="pp-bar-t"><span>${esc(p.title)}</span>${priceHtml(p)}</div><button type="button" class="btn" data-act="pp-bar-add" ${p.soldOut ? 'disabled' : ''}>${p.soldOut ? 'Sold out' : 'Add to cart'}</button></div>
    </div>`;
  };
  function mountProduct(root, { slug }) {
    const p = prod(slug);
    const gal = $('[data-gal]', root);
    const host = $('[data-bb]', root);
    let list = [];
    let cur = 0;
    const drawGal = (c, keep = false) => {
      list = shots(p, c);
      if (!keep) cur = 0;
      gal.innerHTML = `<div class="pp-thumbs" role="group" aria-label="Photos">${list.map((s, i) => `<button type="button" class="ph ph-tile${i === cur ? ' on' : ''}" data-i="${i}" aria-label="${s.other ? `Show ${esc(s.c)}` : `Photo ${i + 1}`}" aria-current="${i === cur}"><img class="${s.pack ? 'pack' : ''}" src="${s.src}" alt="">${s.other ? `<i style="background:${s.hex}"></i>` : ''}</button>`).join('')}</div>
        <button type="button" class="pp-main ph ph-tile" data-zoom aria-label="Zoom photo"><img class="${list[cur].pack ? 'pack' : ''}" src="${list[cur].src}" alt="${esc(p.title)} in ${esc(c.name)}" style="view-transition-name:pimg"><span class="pp-zoom">${icon('expand')}</span><span class="pp-n num">${cur + 1} / ${list.filter((s) => !s.other).length}</span></button>`;
    };
    host.addEventListener('ready', (e) => drawGal(e.detail));
    host.addEventListener('colour', (e) => {
      drawGal(e.detail);
      const im = $('.pp-main img', gal);
      im.style.viewTransitionName = '';
      im.animate([{ opacity: 0, transform: 'scale(1.03)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'cubic-bezier(0.22,0.61,0.21,1)' });
    });
    const box = mountBuyBox(host);
    gal.addEventListener('click', (e) => {
      const t = e.target.closest('[data-i]');
      if (t) {
        const s = list[Number(t.dataset.i)];
        if (s.other) return $(`[data-colour="${CSS.escape(s.c)}"]`, host).click();
        cur = Number(t.dataset.i);
        drawGal(box.col(), true);
        $('.pp-main img', gal).animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380 });
        return;
      }
      if (e.target.closest('[data-zoom]')) zoom(list.filter((s) => !s.other), Math.min(cur, list.filter((s) => !s.other).length - 1), p.title);
    });
    act('pp-bar-add', () => $('[data-add]', host).click());
    // the phone bar appears once the main button has scrolled away
    const bar = $('.pp-bar', root);
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => bar.classList.toggle('show', !e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 }).observe($('.bb-buy', host) ?? host);
  }
  function zoom(list, i, title) {
    const draw = () => `<div class="zm"><div class="zm-top"><span class="num">${i + 1} / ${list.length}</span><button class="icon-btn" data-act="layer-close" aria-label="Close zoom" autofocus>${icon('close')}</button></div><div class="zm-stage"><img src="${list[i].src}" alt="${esc(title)}">${list.length > 1 ? `<button type="button" class="round zm-p" data-z="-1" aria-label="Previous photo">${icon('arrow-l')}</button><button type="button" class="round zm-n" data-z="1" aria-label="Next photo">${icon('arrow')}</button>` : ''}</div></div>`;
    const panel = layers.open('zoom', draw(), { side: 'center', label: 'Photo zoom' });
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (!b) return;
      i = (i + Number(b.dataset.z) + list.length) % list.length;
      panel.innerHTML = draw();
    });
  }
  page({ name: 'product', match: (n) => (n.startsWith('p-') && prod(n.slice(2)) ? { slug: n.slice(2) } : null), title: ({ slug }) => prod(slug).title, html: productHtml, mount: mountProduct });

  /* ---------- search results ---------- */
  page({
    name: 'search',
    match: (n) => (n === 'search' ? {} : null),
    title: () => 'Search',
    html: () => {
      const q = state.query;
      const hits = search(q);
      return `<div class="wrap srp">
        <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><span aria-current="page">Search</span></nav>
        <div class="srp-h"><h1 class="d2" data-rv="lines">${lines(q ? `Results for <em>“${esc(q)}”</em>` : 'Search <em>the store</em>')}</h1><button type="button" class="btn btn-out" data-act="search-open">${icon('search')} Search again</button></div>
        ${hits.length ? `<p class="muted num srp-n">${hits.length} ${hits.length === 1 ? 'piece' : 'pieces'}</p>${App.grid(hits, { eager: true })}` : `<div class="empty"><p class="d3">${q ? 'Nothing matches <em>yet</em>' : 'What are you <em>looking for?</em>'}</p><p class="muted">Try a category or a colour.</p><div class="srch-chips">${D.categories.map((c) => `<a class="chip" href="#c-${c.slug}">${esc(c.name)}</a>`).join('')}</div></div>`}
      </div>`;
    },
  });

  Object.assign(App, { mountBuyBox, mountBuyBoxes });
})();
