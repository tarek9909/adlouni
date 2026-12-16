/*
 * Runs before the store's code has even downloaded: asks the API for the data this page needs,
 * then starts downloading its main photo, so neither waits for the code (about 1 s on a slow phone).
 * The app picks the answers up in src/data/api.ts (window.__early). It also starts the page's own
 * code (the route chunk, named by the build: see earlyScript() in vite.config.ts) and loads the
 * web fonts without holding up the first paint.
 *
 * The requests must match the app's byte for byte, or they are simply wasted:
 * list pages follow listFiltersFromUrl + listQuery in src/data/queries.ts, and
 * src/store.test.ts checks that the two agree.
 */
(function () {
  if (!window.fetch || !window.URLSearchParams) return;
  var early = (window.__early = {});
  var d = document;

  // the server already drew this page and put its data and photo in it (see apps/api/src/modules/seo.ts):
  // only the fonts and the page's code are still worth starting early
  var drawn = d.documentElement.hasAttribute('data-ssr');
  function get(path) {
    if (drawn) return Promise.resolve(null);
    var p = fetch('/api/v1' + path, { headers: { Accept: 'application/json' } });
    p.catch(function () {});
    early[path] = p;
    return p.then(function (r) {
      return r.ok ? r.clone().json() : null;
    });
  }
  // the same `?a=1&b=2` the app's qs() makes: empty values left out, keys in the app's order
  function qs(pairs) {
    var p = new URLSearchParams();
    for (var i = 0; i < pairs.length; i++) {
      var v = pairs[i][1];
      if (v !== undefined && v !== null && v !== '') p.set(pairs[i][0], String(v));
    }
    var s = p.toString();
    return s ? '?' + s : '';
  }
  // the photo the page will show first, at the size the page will pick
  function preload(img, sizes) {
    if (!img || !img.small) return;
    var l = d.createElement('link');
    l.rel = 'preload';
    l.as = 'image';
    l.setAttribute('imagesrcset', img.small + ' 400w, ' + img.medium + ' 800w, ' + img.large + ' 1600w');
    l.setAttribute('imagesizes', sizes);
    l.setAttribute('fetchpriority', 'high');
    d.head.appendChild(l);
  }
  function csv(params, k) {
    return (params.get(k) || '').split(',').filter(Boolean).join(',') || undefined;
  }
  function cents(s) {
    return s && Number(s) >= 0 ? Math.round(Number(s) * 100) : undefined;
  }
  // route -> its code files, written in by the build (empty in development)
  var CHUNKS = /*ROUTE_CHUNKS*/ {};
  function code(route) {
    var files = CHUNKS[route] || [];
    for (var i = 0; i < files.length; i++) {
      var l = d.createElement('link');
      l.rel = 'modulepreload';
      l.href = '/' + files[i];
      d.head.appendChild(l);
    }
  }
  var GRID = '(min-width: 1440px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw';
  function firstCards(r) {
    var items = (r && r.items) || [];
    for (var i = 0; i < Math.min(2, items.length); i++) preload(items[i].image, GRID);
  }

  // the opening lockup (index.html #intro): once per visit, on the home page of a wider screen, and
  // only when this script runs before the first paint, so it never covers a page already seen
  try {
    var intro = d.getElementById('intro');
    if (intro) {
      var seen = sessionStorage.getItem('adl-intro') === '1';
      sessionStorage.setItem('adl-intro', '1');
      var painted = performance.getEntriesByType && performance.getEntriesByType('paint').length > 0;
      var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      // laptops and tablets only: on a phone the first seconds belong to the page itself
      var wide = window.matchMedia && matchMedia('(min-width: 861px)').matches;
      if (!seen && !painted && !still && wide && location.pathname === '/') {
        intro.className = 'intro play';
        intro.addEventListener('animationend', function (e) {
          if (e.animationName === 'intro-up' && intro.parentNode) intro.parentNode.removeChild(intro);
        });
      } else if (intro.parentNode) intro.parentNode.removeChild(intro);
    }
  } catch (e) {
    /* no storage: no lockup */
  }

  // fonts: a normal <link> in the page would block the first paint until Google answers
  var f = d.createElement('link');
  f.rel = 'stylesheet';
  f.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;0,9..144,700;1,9..144,400;1,9..144,500&display=swap';
  d.head.appendChild(f);

  try {
    var path = location.pathname.replace(/\/+$/, '') || '/';
    var params = new URLSearchParams(location.search);
    var m;
    get('/store/config');
    if (path === '/') {
      code('home');
      get('/store/home').then(function (h) {
        if (!h) return;
        // with the banner film on, its still is the first thing on screen (Hero.tsx), else the first slide's photo
        var still = h.hero && h.hero.video ? h.hero.poster || (h.slides && h.slides[0] && h.slides[0].image) : h.slides && h.slides[0] && h.slides[0].image;
        preload(still, '100vw');
      });
    } else if ((m = /^\/products\/([^/]+)$/.exec(path))) {
      code('product');
      get('/products/' + encodeURIComponent(decodeURIComponent(m[1]))).then(function (p) {
        if (!p || !p.photos || !p.photos.length) return;
        var colour = null;
        for (var i = 0; i < p.colours.length && !colour; i++) {
          for (var j = 0; j < p.availability.length; j++) {
            if (p.availability[j].colourId === p.colours[i].id && p.availability[j].inStock) {
              colour = p.colours[i].id;
              break;
            }
          }
        }
        if (!colour && p.colours[0]) colour = p.colours[0].id;
        // the gallery's first photo: the chosen colour's first product shot (a worn lifestyle photo only when it has none)
        var own = [];
        for (var k = 0; k < p.photos.length; k++) {
          if (p.photos[k].colourId === colour || p.photos[k].colourId === null) own.push(p.photos[k]);
        }
        var base = own.length ? own : p.photos;
        var first = base[0];
        for (var n = 0; n < base.length; n++) {
          if (base[n].kind !== 'lifestyle') {
            first = base[n];
            break;
          }
        }
        preload(first.urls, '(min-width: 1024px) 55vw, 100vw');
      });
    } else if (path === '/sale' || (m = /^\/c\/([^/]+)$/.exec(path))) {
      code('list');
      var sale = path === '/sale' || params.get('sale') === '1';
      get(
        '/products' +
          qs([
            ['category', m ? decodeURIComponent(m[1]) : undefined],
            ['sale', sale ? '1' : undefined],
            ['sizes', csv(params, 'sizes')],
            ['colours', csv(params, 'colours')],
            ['minPrice', cents(params.get('min'))],
            ['maxPrice', cents(params.get('max'))],
            ['sort', params.get('sort') || 'newest'],
            ['inStock', params.get('stock') === '1' ? '1' : undefined],
            ['limit', 24],
          ]),
      ).then(firstCards);
    } else if (path === '/search') {
      code('search');
      var q = (params.get('q') || '').trim();
      if (q.trim().length >= 2) get('/search' + qs([['q', q], ['limit', 48]])).then(firstCards);
    }
  } catch (e) {
    /* the app fetches everything itself anyway */
  }
})();
