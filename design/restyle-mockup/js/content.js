/* About us (with the family film), info pages, page not found and the style guide. */
(() => {
  'use strict';
  const { D, $, $$, esc, money, icon, lines, seal, prod, page } = App;

  /* ---------- About us ---------- */
  const chapters = [
    ['img/story/shopfront.jpg', 'The Adlouni shopfront at night', 'One shopfront', 'It began with <em>one shopfront</em>', 'Hajj Samer Adlouni opened the business in Saida. It was never just a profession. It was a craft he carried with him, and it became known across Saida and its surroundings.'],
    ['img/story/tape.jpg', 'A tape measure held against dark cloth', 'The craft', 'Every piece, <em>its due</em>', 'A tape measure, a careful fold, the right size found before you ask. As Hajj Samer says, each piece is given its due. With the love of the people, the house grew.'],
    ['img/story/father-son.jpg', 'Hajj Samer and one of his sons in the shop, arms crossed, smiling', 'Father and sons', 'Tradition, <em>worn today</em>', 'His sons work beside him and bring their own trades to the counter. Together they combine traditional trade with modern fashion.'],
  ];
  const values = [['Heritage', 'Nearly five decades of trust.'], ['Craft', 'Every piece given its due.'], ['Family', 'From the eldest to the youngest.'], ['Modern', 'Traditional values, current style.']];
  const aboutHtml = () => `<div class="ab">
    <section class="ab-hero"><div class="wrap ab-hero-in">
      <div class="ab-hero-t"><p class="eyebrow" data-rv>Our story · Saida · Since 1977</p><h1 class="d1" data-rv="lines">${lines('Dressed by', '<em>family.</em>')}</h1><p class="lead" data-rv style="--d:200ms">A family menswear house, dressing every generation. Hajj Samer’s house welcomes children, youth and men: the entire family.</p></div>
      <div class="ab-hero-m"><div class="ph r-32" data-rv="mask"><img src="img/story/family.jpg" alt="Hajj Samer Adlouni seated in the shop, with his three sons standing behind him" data-plx="0.05"></div><div class="ab-seal" data-plx="0.1">${seal(128)}</div></div>
    </div></section>

    <section class="sec ab-film on-dark"><div class="wrap ab-film-in">
      <div class="film" data-film>
        <video playsinline preload="metadata" poster="video/about-poster.jpg" src="video/about.mp4"></video>
        <button type="button" class="film-play" data-film-play aria-label="Play the film">${icon('play')}</button>
        <div class="film-bar"><button type="button" class="icon-btn" data-film-toggle aria-label="Pause">${icon('pause')}</button><div class="film-line" data-film-seek role="slider" tabindex="0" aria-label="Position in the film" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div><span class="num" data-film-t>0:00</span><button type="button" class="icon-btn" data-film-mute aria-label="Mute">${icon('sound')}</button></div>
      </div>
      <div class="ab-film-t"><p class="eyebrow" data-rv>The film · 1 minute</p><h2 class="d2" data-rv="lines">${lines('A story that', '<em>can’t be written.</em>')}</h2><p class="lead" data-rv>Father and sons tell it themselves, in the shop where it happened. In Arabic, with English subtitles.</p><blockquote class="ab-q" data-rv><p>“From the eldest to the youngest.”</p><footer>The Adlouni family</footer></blockquote></div>
    </div></section>

    <section class="sec ab-ch"><div class="wrap">${chapters
      .map(
        ([src, alt, eye, h, text], i) => `<article class="ch${i % 2 ? ' ch-r' : ''}"><div class="ch-m"><div class="ph r-45" data-rv="mask"><img src="${src}" alt="${esc(alt)}" loading="lazy" data-plx="0.04"></div><span class="ch-n num" aria-hidden="true">0${i + 1}</span></div><div class="ch-t"><p class="eyebrow" data-rv>${eye}</p><h2 class="d2" data-rv="lines">${lines(h)}</h2><p class="lead" data-rv>${text}</p></div></article>`,
      )
      .join('')}</div></section>

    <section class="sec-tight ab-val on-paper"><div class="wrap"><div class="sec-h"><div><p class="eyebrow" data-rv>What we stand for</p><h2 class="d2" data-rv="lines">${lines('Four words, <em>one house</em>')}</h2></div></div>
      <div class="ab-vals">${values.map(([t, d], i) => `<div class="ab-v" data-rv style="--d:${i * 90}ms"><span class="num">0${i + 1}</span><p class="d3">${t}</p><p class="muted">${d}</p></div>`).join('')}</div></div></section>

    <section class="sec ab-br"><div class="wrap"><div class="sec-h"><div><p class="eyebrow" data-rv>Visit us</p><h2 class="d2" data-rv="lines">${lines('Three branches, <em>one welcome</em>')}</h2></div><div class="sec-h-r" data-rv><span class="muted">Come try it on.</span></div></div>
      <div class="ab-brs">${[1, 2, 3].map((n) => `<div class="ab-b" data-rv style="--d:${(n - 1) * 90}ms">${icon('pin')}<p class="d4">Branch ${n}</p><p class="muted">[Street or landmark], Saida</p><p class="muted">[Opening hours]</p></div>`).join('')}</div>
      <p class="mock-note">Mockup note: the branch addresses and hours are placeholders for the client to fill in.</p>
      <div class="ab-cta" data-rv><a class="btn btn-lg" href="#c-jackets">Shop jackets ${icon('arrow', 'arr')}</a><a class="btn btn-out btn-lg" href="#page-contact">Contact us</a></div>
    </div></section>
  </div>`;

  function mountAbout(root) {
    const box = $('[data-film]', root);
    const v = $('video', box);
    const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const set = () => {
      box.classList.toggle('is-playing', !v.paused);
      $('[data-film-toggle]', box).innerHTML = icon(v.paused ? 'play' : 'pause');
      $('[data-film-toggle]', box).setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
    };
    const toggle = () => (v.paused ? v.play().catch(() => {}) : v.pause());
    $('[data-film-play]', box).addEventListener('click', () => (box.classList.add('is-started'), toggle()));
    $('[data-film-toggle]', box).addEventListener('click', toggle);
    v.addEventListener('click', toggle);
    v.addEventListener('play', set);
    v.addEventListener('pause', set);
    v.addEventListener('timeupdate', () => {
      const k = v.duration ? v.currentTime / v.duration : 0;
      $('.film-line i', box).style.transform = `scaleX(${k})`;
      $('[data-film-t]', box).textContent = fmt(v.currentTime);
      $('[data-film-seek]', box).setAttribute('aria-valuenow', String(Math.round(k * 100)));
    });
    const seek = $('[data-film-seek]', box);
    seek.addEventListener('click', (e) => {
      const r = seek.getBoundingClientRect();
      if (v.duration) v.currentTime = ((e.clientX - r.left) / r.width) * v.duration;
    });
    seek.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') v.currentTime += 5;
      if (e.key === 'ArrowLeft') v.currentTime -= 5;
    });
    $('[data-film-mute]', box).addEventListener('click', (e) => {
      v.muted = !v.muted;
      e.currentTarget.innerHTML = icon(v.muted ? 'mute' : 'sound');
      e.currentTarget.setAttribute('aria-label', v.muted ? 'Unmute' : 'Mute');
    });
  }
  page({ name: 'about', match: (n) => (n === 'about' ? {} : null), title: () => 'About us', html: aboutHtml, mount: mountAbout });

  /* ---------- info pages ---------- */
  const infoHtml = ({ slug }) => {
    const p = D.pages.find((x) => x.slug === slug);
    const body = p.faqs
      ? `<div class="pp-acc">${p.faqs.map(([q, a], i) => `<details class="acc" ${i ? '' : 'open'}><summary>${esc(q)} ${icon('plus')}</summary><div class="acc-body"><p>${esc(a)}</p></div></details>`).join('')}</div>`
      : `<p class="info-p">${esc(p.body)}</p>${slug === 'contact' ? `<ul class="info-c"><li>${icon('mail')}<span>${esc(D.store.email)}</span></li><li>${icon('pin')}<span>Three branches in Saida</span></li></ul>` : ''}`;
    return `<div class="wrap info">
      <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><span aria-current="page">${esc(p.title)}</span></nav>
      <div class="info-in">
        <nav class="info-nav" aria-label="Help pages"><p class="label">Help</p>${D.pages.map((x) => `<a class="ul" href="#page-${x.slug}" ${x.slug === slug ? 'aria-current="page"' : ''}>${esc(x.title)}</a>`).join('')}<a class="ul" href="#about">About us</a></nav>
        <article class="info-a"><p class="eyebrow" data-rv>Help</p><h1 class="d2" data-rv="lines">${lines(esc(p.title))}</h1><div class="info-b" data-rv style="--d:150ms">${body}</div>
          <div class="info-more" data-rv><p class="d4">Still need a hand?</p><p class="muted">Write to ${esc(D.store.email)} and we will reply.</p><a class="lnk" href="#page-contact">Contact us ${icon('arrow')}</a></div></article>
      </div>
    </div>`;
  };
  page({ name: 'info', match: (n) => (n.startsWith('page-') && D.pages.some((p) => p.slug === n.slice(5)) ? { slug: n.slice(5) } : null), title: ({ slug }) => D.pages.find((p) => p.slug === slug).title, html: infoHtml });

  /* ---------- style guide ---------- */
  const colours = [['Adlouni Black', '#141414', 'Logo, text, buttons', 'var(--ink)', true], ['Pure White', '#FFFFFF', 'Product tiles, cards', 'var(--paper)'], ['Souk Cream', '#F5EFE3', 'Main background', 'var(--cream)'], ['Saida Sand', '#E1D2B8', 'Panels, dividers', 'var(--sand)'], ['Shopfront Gold', '#B38B4D', 'Hairlines only, never text', 'var(--gold)', true]];
  const motions = [['Lines rise', 'Headings come up out of a mask, one line after another.', '1.05 s'], ['Photo unmask', 'Photos open from the top while settling from a slight zoom.', '1.25 s'], ['Ink in', 'The brand sentence takes its ink word by word as you scroll.', 'scroll'], ['Fill wipe', 'Button fills wipe up from the bottom on hover.', '0.42 s'], ['Sheet and curtain', 'The page rises over the banner; the footer is uncovered at the end.', 'scroll'], ['Running band', 'The announcement and lookbook move steadily and stop under the pointer.', '42 s loop']];
  const styleHtml = () => {
    const a = prod('moncler-hybrid-down-jacket');
    const b = prod('qp-hooded-track-set');
    return `<div class="wrap sg-page">
      <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><span aria-current="page">Style guide</span></nav>
      <p class="eyebrow">For the build</p><h1 class="d1" data-rv="lines">${lines('Style <em>guide</em>')}</h1>
      <p class="lead">The brand identity is unchanged: the lockup, the five colours, Playfair Display with Jost. What is new is how they are composed and how they move.</p>

      <section class="sgs"><h2 class="d3">Colour</h2><div class="sg-cols">${colours.map(([n, hex, use, v, dark]) => `<div class="sg-col"><div class="sg-chip" style="background:${v}"></div><p class="d4">${n}</p><p class="muted num">${hex}</p><p class="muted">${use}</p></div>`).join('')}</div><p class="muted">Cream and white 65%, black 25%, sand 8%, gold 2%. No red: sale tags are black with cream text. A muted red appears only for form errors.</p></section>

      <section class="sgs"><h2 class="d3">Type</h2><div class="sg-type">
        <div><p class="label">Display 1 · Playfair Display 500</p><p class="d1">Dressed by <em>family.</em></p></div>
        <div><p class="label">Display 2</p><p class="d2">Featured <em>pieces</em></p></div>
        <div><p class="label">Display 3</p><p class="d3">Every size, <em>every generation</em></p></div>
        <div><p class="label">Display 4</p><p class="d4">Moncler Hybrid Down Jacket</p></div>
        <div><p class="label">Body · Jost 400</p><p class="lead">Lebanese menswear since 1977, from the eldest to the youngest. Pay cash when it arrives.</p></div>
        <div><p class="label">Eyebrow · Jost 500, tracked</p><p class="eyebrow">Saida · Since 1977</p></div>
      </div></section>

      <section class="sgs"><h2 class="d3">Buttons and links</h2><div class="sg-row"><button class="btn" type="button">Add to cart ${icon('arrow', 'arr')}</button><button class="btn btn-out" type="button">Our story</button><button class="btn btn-sm" type="button">Apply</button><button class="btn" type="button" disabled>Sold out</button><button class="btn is-busy" type="button"><span class="spin"></span> Placing your order</button><a class="lnk" href="#styleguide">View all ${icon('arrow')}</a></div>
        <div class="sg-row sg-dark on-dark"><button class="btn btn-light" type="button">Shop jackets ${icon('arrow', 'arr')}</button><button class="btn btn-ghost-light" type="button">Our story</button><button class="round" type="button" aria-label="Previous">${icon('arrow-l')}</button><button class="round" type="button" aria-label="Next">${icon('arrow')}</button></div></section>

      <section class="sgs"><h2 class="d3">Tags, chips, colours and sizes</h2><div class="sg-row"><span class="tag">−20%</span><span class="tag tag-soft">Sold out</span><span class="chip">Jackets <span class="muted num">16</span></span><span class="chip is-on">Size L ${icon('close')}</span></div>
        <div class="sg-row"><button type="button" class="sw" aria-checked="true" style="background:#1A1A1A" aria-label="Black, chosen"></button><button type="button" class="sw" aria-checked="false" style="background:#5C4033" aria-label="Brown"></button><button type="button" class="sw is-out" aria-checked="false" style="background:#D8C9B0" aria-label="Beige, sold out"></button><span class="sg-gap"></span><span class="sg-sizes sizes"><button type="button" class="size" aria-checked="false">M</button><button type="button" class="size" aria-checked="true">L</button><button type="button" class="size is-out" aria-checked="false">XL</button></span><span class="qty" role="group" aria-label="Quantity"><button type="button" aria-label="One less">${icon('minus')}</button><output>1</output><button type="button" aria-label="One more">${icon('plus')}</button></span></div></section>

      <section class="sgs"><h2 class="d3">Form fields</h2><div class="sg-fields"><div class="field"><label for="sg1">Full name</label><input class="input" id="sg1" placeholder="First and last name"><p class="hint">Resting state.</p></div><div class="field"><label for="sg2">Mobile number</label><input class="input" id="sg2" value="70 123 456"><p class="hint">We call or WhatsApp you to confirm.</p></div><div class="field has-err"><label for="sg3">Street</label><input class="input" id="sg3" aria-invalid="true"><p class="err">Enter your street.</p></div><div class="field"><label for="sg4">Region</label><select class="select" id="sg4"><option>Saida · $2 delivery</option></select></div></div></section>

      <section class="sgs"><h2 class="d3">Product card</h2><p class="muted">White tile, category, name, price and colours. On hover: the second photo and a quick-add bar. Sold-out pieces stay visible, dimmed.</p><div class="pgrid sg-cards">${App.card(a)}${App.card(prod('prada-woolen-sweatshirt'))}${App.card(prod('boss-drawstring-chinos'))}${App.card(b)}</div></section>

      <section class="sgs"><h2 class="d3">Motion</h2><p class="muted">One calm family: long ease-outs, masks and fades. No bounce, no shake. Everything switches off for visitors who ask for reduced motion.</p><div class="sg-motion">${motions.map(([t, d, time]) => `<div class="sg-m"><p class="d4">${t}</p><p class="muted">${d}</p><span class="tag tag-soft num">${time}</span></div>`).join('')}</div>
        <div class="sg-row"><button type="button" class="btn btn-out btn-sm" data-act="sg-replay">Replay the reveals</button><span class="muted num">Easing: cubic-bezier(0.22, 0.61, 0.21, 1)</span></div>
        <div class="sg-demo" data-sg-demo><div class="ph r-32" data-rv="mask"><img src="img/life/05.jpg" alt=""></div><div><p class="eyebrow" data-rv>Saida · Since 1977</p><p class="d2" data-rv="lines">${lines('Dressed by', '<em>family.</em>')}</p></div><div class="sg-seal">${seal(120)}</div></div></section>

      <section class="sgs"><h2 class="d3">Icons</h2><div class="sg-icons">${['bag', 'search', 'menu', 'close', 'arrow', 'plus', 'minus', 'check', 'filter', 'ruler', 'truck', 'cash', 'user', 'swap', 'mail', 'pin', 'play', 'sound'].map((n) => `<span title="${n}">${icon(n)}</span>`).join('')}</div><p class="muted">One line weight (1.5), round caps, drawn on a 24 grid.</p></section>
    </div>`;
  };
  App.act('sg-replay', () => {
    const els = $$('[data-sg-demo] [data-rv]');
    els.forEach((el) => el.classList.remove('in'));
    setTimeout(() => els.forEach((el) => el.classList.add('in')), 350);
  });
  page({ name: 'styleguide', match: (n) => (n === 'styleguide' ? {} : null), title: () => 'Style guide', html: styleHtml });

  /* ---------- page not found ---------- */
  page({
    name: 'lost',
    fallback: true,
    title: () => 'Page not found',
    html: () => `<div class="wrap empty empty-page lost"><span class="lost-n" aria-hidden="true">404</span><p class="eyebrow">Page not found</p><h1 class="d2" data-rv="lines">${lines('This page is', '<em>not on the rail.</em>')}</h1><p class="muted">It may have moved, or the piece has sold out. The rest of the store is right here.</p><div class="lost-a"><a class="btn" href="#home">Back to the shop ${icon('arrow', 'arr')}</a><button type="button" class="btn btn-out" data-act="search-open">${icon('search')} Search</button></div><div class="srch-chips">${D.categories.map((c) => `<a class="chip" href="#c-${c.slug}">${esc(c.name)}</a>`).join('')}</div></div>`,
  });
})();
