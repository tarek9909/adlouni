/* Home: video banner with the store's slides as headlines, then the page rises over it like a sheet. */
(() => {
  'use strict';
  const { D, $, $$, esc, money, icon, lines, seal, state, prod, cat, inCat, cover, priceHtml, page, reduced } = App;

  const lastItalic = (t) => t.replace(/(\S+)$/, '<em>$1</em>');
  const slides = () => [
    { h: lines('Dressed by', '<em>family.</em>'), short: 'Dressed by family', text: 'Lebanese menswear since 1977, from the eldest to the youngest. Pay cash when it arrives.', button: 'Shop jackets', to: 'c-jackets', more: { label: 'Our story', to: 'about' } },
    ...D.slides.map((s) => ({ h: lines(lastItalic(esc(s.title))), short: s.title, text: s.text, button: s.button, to: s.to })),
  ];

  const hero = () => {
    const ss = slides();
    return `<section class="hero" aria-roledescription="carousel" aria-label="Highlights">
      <div class="hero-media"><video autoplay muted loop playsinline preload="auto" poster="video/hero-poster.jpg" src="video/hero.mp4" aria-hidden="true" tabindex="-1"></video></div>
      <div class="hero-shade"></div>
      <div class="hero-in wrap">
        <div class="hero-copy">
          <p class="eyebrow hero-eye">Saida · Since 1977</p>
          <div class="hero-slides">${ss
            .map(
              (s, i) => `<div class="hs${i ? '' : ' on'}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${ss.length}" ${i ? 'aria-hidden="true"' : ''}>
              <${i ? 'h2' : 'h1'} class="d1">${s.h}</${i ? 'h2' : 'h1'}>
              <p class="hero-t">${esc(s.text)}</p>
              <div class="hero-cta"><a class="btn btn-light btn-lg" href="#${s.to}" ${i ? 'tabindex="-1"' : ''}>${esc(s.button)} ${icon('arrow', 'arr')}</a>${s.more ? `<a class="btn btn-ghost-light btn-lg" href="#${s.more.to}">${esc(s.more.label)}</a>` : ''}</div>
            </div>`,
            )
            .join('')}</div>
        </div>
        <div class="hero-seal">${seal(148)}</div>
      </div>
      <div class="hero-foot wrap">
        <div class="hero-tabs">${ss.map((s, i) => `<button type="button" class="ht${i ? '' : ' on'}" data-i="${i}" aria-label="Show slide ${i + 1}: ${esc(s.short)}" aria-current="${i ? 'false' : 'true'}"><span class="ht-n num">0${i + 1}</span><span class="ht-t">${esc(s.short)}</span><i class="ht-bar"><b></b></i></button>`).join('')}</div>
        <button type="button" class="hero-pause" aria-label="Pause the banner video" aria-pressed="false">${icon('pause')}</button>
      </div>
    </section>`;
  };

  const secHead = (eye, h, right = '') => `<div class="sec-h"><div><p class="eyebrow" data-rv>${eye}</p><h2 class="d2" data-rv="lines">${h}</h2></div>${right ? `<div class="sec-h-r" data-rv>${right}</div>` : ''}</div>`;

  const catCard = (c, i) => `<a class="cat zoom-host" href="#c-${c.slug}" data-rv style="--d:${Math.min(i, 4) * 80}ms">
      <div class="ph r-34 zoom ${c.life ? '' : 'ph-tile'}"><img class="${c.life ? '' : 'pack'}" src="${c.life ?? c.cover}" alt="" loading="lazy"></div>
      <div class="cat-l"><span class="d4">${esc(c.name)}<sup class="sup num">${c.count}</sup></span><span class="cat-go">Explore ${icon('arrow')}</span></div>
    </a>`;

  const look = (n, slug) => {
    const p = slug ? prod(slug) : null;
    const inner = `<div class="ph r-34"><img src="img/life/${n}.jpg" alt="${p ? esc(p.title) + ', worn' : ''}" loading="lazy"></div>${p ? `<span class="look-l"><span>${esc(p.title)}</span><span class="num">${money(App.price(p).now)}</span></span>` : ''}`;
    return p ? `<a class="look" href="#p-${p.slug}">${inner}</a>` : `<div class="look">${inner}</div>`;
  };

  const html = () => {
    const featured = D.products.filter((p) => p.featured);
    const week = prod('prada-woolen-sweatshirt');
    const spot = ['wool-overcoat', 'moncler-hybrid-down-jacket', 'classic-leather-jacket', 'loro-piana-hybrid-puffer'].map(prod);
    const looks = [
      ['11', 'prada-woolen-sweatshirt'], ['04', 'boss-drawstring-chinos'], ['06', 'moncler-woolen-sweatshirt'], ['01', 'timberland-quarter-zip'], ['13', 'wool-overcoat'],
      ['08', 'hermes-graphic-sweatshirt'], ['12', 'prada-woolen-sweatshirt'], ['03', 'dirossi-quarter-zip'], ['07', 'qp-hooded-track-set'], ['10', 'zara-drawstring-chinos'],
    ];
    const lookRow = looks.map(([n, s]) => look(n, s)).join('');
    return `${hero()}
    <div class="sheet">
      ${state.sale ? `<a class="strip" href="#sale"><span>Sale · up to 20% off jackets</span><span class="ul">Shop the sale</span></a>` : ''}

      <section class="sec stmt"><div class="wrap">
        <p class="eyebrow" data-rv>Dressed by family</p>
        <p class="stmt-t ink-in">Dressing Saida’s families since 1977. From the eldest <span class="pill"><img src="img/story/founder.jpg" alt=""></span> to the youngest <span class="pill"><img src="img/life/11.jpg" alt=""></span>, every piece is given its due.</p>
        <div class="stmt-f" data-rv><a class="lnk" href="#about">Our story ${icon('arrow')}</a><span class="muted">Hajj Samer Adlouni · Saida</span></div>
      </div></section>

      <section class="sec-tight cats">
        <div class="wrap">${secHead('The store', lines('Shop by <em>category</em>'), `<button class="round" type="button" data-rail-prev="cats" aria-label="Previous categories">${icon('arrow-l')}</button><button class="round" type="button" data-rail-next="cats" aria-label="More categories">${icon('arrow')}</button>`)}</div>
        <div class="rail" data-rail="cats" tabindex="0" role="group" aria-label="Categories">${D.categories.map(catCard).join('')}</div>
        <div class="rail-bar" data-rail-bar="cats"><i></i></div>
      </section>

      <section class="sec feat"><div class="wrap">
        ${secHead('Chosen this week', lines('Featured <em>pieces</em>'), `<span class="muted num">${featured.length} pieces</span>`)}
        ${App.grid(featured)}
      </div></section>

      <section class="sec-tight"><div class="wrap duo">
        <a class="ban zoom-host" href="#c-quarter-zips"><div class="ph r-45 zoom" data-rv="mask"><img src="img/life/09.jpg" alt="" loading="lazy"></div><div class="ban-c" data-rv style="--d:250ms"><p class="eyebrow">Quarter-zips</p><h3 class="d3">The smart layer for <em>cooler days</em></h3><span class="btn btn-light btn-sm">Shop quarter-zips ${icon('arrow', 'arr')}</span></div></a>
        <a class="ban zoom-host" href="#c-classics"><div class="ph r-45 zoom" data-rv="mask" style="--d:120ms"><img src="img/life/10.jpg" alt="" loading="lazy"></div><div class="ban-c" data-rv style="--d:370ms"><p class="eyebrow">Classics · M to 6XL</p><h3 class="d3">Every size, <em>every generation</em></h3><span class="btn btn-light btn-sm">Shop classics ${icon('arrow', 'arr')}</span></div></a>
      </div></section>

      <section class="sec potw on-dark"><div class="wrap potw-in">
        <div class="potw-media"><div class="ph r-45" data-rv="mask" data-bb-media></div><div class="potw-seal" data-plx="0.06">${seal(124)}</div></div>
        <div class="potw-body">
          <p class="eyebrow" data-rv>Piece of the week</p>
          <h2 class="d2" data-rv="lines">${lines('Prada Woolen', '<em>Sweatshirt</em>')}</h2>
          <p class="lead" data-rv>${esc(week.desc)} Shown in three of its five colours.</p>
          <div data-rv data-bb="${week.slug}" data-bb-colour="Blue"></div>
          <a class="lnk" data-rv href="#p-${week.slug}">View full details ${icon('arrow')}</a>
        </div>
      </div></section>

      <section class="sec spot"><div class="wrap spot-in">
        <a class="spot-hero zoom-host" href="#c-jackets"><div class="ph zoom" data-rv="mask"><img src="img/life/13.jpg" alt="" loading="lazy"></div><div class="spot-c"><p class="eyebrow">${cat('jackets').count} pieces</p><h2 class="d2">Jackets for <em>winter</em></h2><p>${esc(cat('jackets').blurb)}</p><span class="btn btn-light">Shop jackets ${icon('arrow', 'arr')}</span></div></a>
        <div class="pgrid-2">${spot.map((p, i) => App.card(p, { d: (i % 2) * 90 })).join('')}</div>
      </div></section>

      <section class="sec her on-paper"><div class="wrap her-in">
        <div class="her-media"><div class="ph r-32" data-rv="mask"><img src="img/story/family.jpg" alt="Hajj Samer Adlouni seated in the shop, with his three sons standing behind him" loading="lazy" data-plx="0.05"></div><div class="her-small" data-plx="0.1"><div class="ph r-45" data-rv="mask" style="--d:200ms"><img src="img/story/shopfront.jpg" alt="The Adlouni shopfront at night" loading="lazy"></div></div></div>
        <div class="her-body">
          <p class="eyebrow" data-rv>Our story</p>
          <h2 class="d2" data-rv="lines">${lines('A house that welcomes', '<em>every generation.</em>')}</h2>
          <p class="lead" data-rv>Hajj Samer Adlouni opened the shop in Saida, and it has dressed the city’s families ever since: children, youth and men, from the eldest to the youngest. Today his sons work beside him across three branches.</p>
          <dl class="her-stats" data-rv><div><dt>Since</dt><dd class="num" data-count="1977">1977</dd></div><div><dt>Branches</dt><dd class="num" data-count="3">3</dd></div><div><dt>Sizes up to</dt><dd class="num">6XL</dd></div></dl>
          <div data-rv><a class="btn btn-out" href="#about">${icon('play')} Watch the film</a></div>
        </div>
      </div></section>

      <section class="sec looks">
        <div class="wrap">${secHead('Lookbook', lines('Worn <em>well</em>'), `<span class="muted">Tap a photo to shop the piece</span>`)}</div>
        <div class="mq looks-mq" data-rv="fade"><div class="mq-track">${lookRow}</div><div class="mq-track" aria-hidden="true">${lookRow.replaceAll('<a ', '<a tabindex="-1" ')}</div></div>
      </section>

      <section class="sec-tight svc"><div class="wrap svc-in">
        ${[
          ['cash', 'Cash on delivery', 'Pay when your order arrives.'],
          ['user', 'No account needed', 'Order with your name and phone.'],
          ['swap', 'Easy exchanges', 'Wrong size? We swap it.'],
          ['truck', 'Delivery across Lebanon', 'The fee depends on your region.'],
        ]
          .map(([ic, t, d], i) => `<div class="svc-i" data-rv style="--d:${i * 90}ms">${icon(ic)}<p class="d4">${t}</p><p class="muted">${d}</p></div>`)
          .join('')}
      </div></section>
    </div>`;
  };

  function mount(root) {
    /* banner: headlines advance when their progress bar ends; hovering holds them */
    const heroEl = $('.hero', root);
    const hs = $$('.hs', heroEl);
    const tabs = $$('.ht', heroEl);
    const video = $('video', heroEl);
    const show = (i) => {
      hs.forEach((s, k) => {
        s.classList.toggle('on', k === i);
        k === i ? s.removeAttribute('aria-hidden') : s.setAttribute('aria-hidden', 'true');
        $$('a', s).forEach((a) => (a.tabIndex = k === i ? 0 : -1));
      });
      tabs.forEach((t, k) => {
        t.classList.remove('on');
        void t.offsetWidth;
        t.classList.toggle('on', k === i);
        t.setAttribute('aria-current', String(k === i));
      });
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => show(i));
      $('b', t).addEventListener('animationend', () => show((i + 1) % tabs.length));
    });
    if (reduced()) video.pause();
    else {
      // the first headline rises in once the page (and the opening lockup, if it plays) is ready
      hs[0].classList.remove('on');
      tabs[0].classList.remove('on');
      setTimeout(() => heroEl.isConnected && show(0), document.getElementById('intro') ? 1500 : 120);
    }
    const pause = $('.hero-pause', heroEl);
    pause.addEventListener('click', () => {
      const off = !video.paused;
      off ? video.pause() : video.play().catch(() => {});
      heroEl.classList.toggle('is-held', off);
      pause.setAttribute('aria-pressed', String(off));
      pause.setAttribute('aria-label', off ? 'Play the banner video' : 'Pause the banner video');
      pause.innerHTML = icon(off ? 'play' : 'pause');
    });
    // the banner stays pinned behind the page: stop decoding the film once it is covered
    if ('IntersectionObserver' in window) {
      const mark = $('.stmt', root);
      new IntersectionObserver(([e]) => {
        const covered = e.boundingClientRect.top < innerHeight * 0.1;
        if (covered && !video.paused) (video.pause(), (video.dataset.auto = '1'));
        else if (!covered && video.dataset.auto && !heroEl.classList.contains('is-held')) (video.play().catch(() => {}), delete video.dataset.auto);
      }, { threshold: [0, 0.1, 0.9, 1], rootMargin: '0px 0px 0px 0px' }).observe(mark);
    }

    /* numbers that count up when they come into view */
    $$('[data-count]', root).forEach((el) => {
      const to = Number(el.dataset.count);
      if (reduced() || !('IntersectionObserver' in window)) return;
      const from = to > 100 ? to - 40 : 0;
      el.textContent = from;
      const io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (t) => {
          const k = Math.min(1, (t - t0) / 1500);
          el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }, { threshold: 0.6 });
      io.observe(el);
    });

    App.mountBuyBoxes(root);
  }

  page({ name: 'home', match: (n) => (n === 'home' ? {} : null), title: () => 'Home', html, mount });
})();
