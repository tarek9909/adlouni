/* Checkout (cash on delivery, no account) and the order page with its progress line. */
(() => {
  'use strict';
  const { D, $, $$, esc, money, icon, lines, state, prod, colourOf, cover, price, cart, page, go, totals } = App;

  const sumLines = (ls) =>
    ls
      .map((l) => {
        const p = prod(l.slug);
        return `<li class="sl"><span class="ph ph-tile r-45"><img class="pack" src="${cover(p, colourOf(p, l.colour))}" alt=""><b class="num">${l.qty}</b></span><span class="sl-t">${esc(p.title)}<em>${esc(l.colour)} · Size ${esc(l.size)}</em></span><span class="num">${money(price(p).now * l.qty)}</span></li>`;
      })
      .join('');

  const ADDR = [
    ['street', 'Street', 'address-line1', 'e.g. Riad El Solh Street'],
    ['building', 'Building', 'address-line2', 'Name or number'],
    ['floor', 'Floor', 'off', 'e.g. 3rd'],
    ['ref', 'Reference point', 'off', 'A landmark near you'],
  ];
  const field = (id, label, type, auto, ph, hint = '', req = true) => `<div class="field" data-field="${id}"><label for="co-${id}">${label}</label><input class="input" id="co-${id}" name="${id}" type="${type}" autocomplete="${auto}" placeholder="${esc(ph)}" ${req ? 'required' : ''}>${hint ? `<p class="hint">${hint}</p>` : ''}<p class="err" id="co-${id}-err"></p></div>`;

  const checkoutHtml = () => {
    if (!cart.lines.length)
      return `<div class="wrap empty empty-page"><p class="eyebrow">Checkout</p><h1 class="d2">Your cart is <em>empty</em></h1><p class="muted">Add a piece first, then come back to check out.</p><a class="btn" href="#c-jackets">Shop jackets ${icon('arrow', 'arr')}</a><button type="button" class="lnk" data-act="guide-fill">Mockup: put three pieces in the cart</button></div>`;
    return `<div class="wrap co">
      <nav class="crumb" aria-label="Breadcrumb"><a class="ul" href="#home">Home</a><span>/</span><span aria-current="page">Checkout</span></nav>
      <h1 class="d2 co-h" data-rv="lines">${lines('Check<em>out</em>')}</h1>
      <ol class="co-steps" aria-label="Steps"><li class="on">Your details</li><li>Delivery</li><li>Cash on delivery</li></ol>
      <form class="co-in" novalidate data-checkout>
        <div class="co-form">
          <section class="co-sec" aria-labelledby="h-you"><h2 class="co-st" id="h-you"><span class="num">01</span>Who is it for?</h2>
            <div class="co-grid">${field('name', 'Full name', 'text', 'name', 'First and last name')}${field('phone', 'Mobile number', 'tel', 'tel', '70 123 456', 'We call or WhatsApp you to confirm.')}<div class="co-wide">${field('email', 'Email (optional)', 'email', 'email', 'you@example.com', 'For promo codes and offers. No spam; unsubscribe any time.', false)}</div></div>
          </section>
          <section class="co-sec" aria-labelledby="h-where"><h2 class="co-st" id="h-where"><span class="num">02</span>Where should it go?</h2>
            <div class="co-grid">
              <div class="field co-wide" data-field="area"><label for="co-area">Region</label><select class="select" id="co-area" name="area" required><option value="">Choose your region</option>${D.areas.map((a) => `<option value="${a.id}">${esc(a.name)} · ${money(a.fee)} delivery</option>`).join('')}</select><p class="hint">The delivery fee depends on your region. <span class="mock-inline">Mockup: example regions and fees.</span></p><p class="err"></p></div>
              ${ADDR.map(([id, l, auto, ph]) => field(id, l, 'text', auto, ph)).join('')}
              <div class="co-wide">${field('note', 'Note for the courier (optional)', 'text', 'off', 'e.g. call when you arrive', '', false)}</div>
            </div>
          </section>
          <section class="co-sec" aria-labelledby="h-pay"><h2 class="co-st" id="h-pay"><span class="num">03</span>How you pay</h2>
            <div class="co-pay">${icon('cash')}<div><p class="d4">Cash on delivery</p><p class="muted">Pay the courier when your order arrives. Nothing to pay now.</p></div><span class="tag">Selected</span></div>
          </section>
        </div>
        <aside class="co-sum" aria-labelledby="h-sum"><div class="co-card">
          <h2 class="d4" id="h-sum">Your order <span class="sup num">${cart.count()}</span></h2>
          <ul class="sls">${sumLines(cart.lines)}</ul>
          <div data-co-tot>${totals(null)}</div>
          <button class="btn btn-lg btn-block" type="submit">Place order ${icon('arrow', 'arr')}</button>
          <p class="drw-note">${icon('check')} No account needed · exchanges are easy</p>
        </div></aside>
      </form>
    </div>`;
  };

  function mountCheckout(root) {
    const form = $('[data-checkout]', root);
    if (!form) return;
    const area = $('#co-area', form);
    const fee = () => D.areas.find((a) => String(a.id) === area.value)?.fee ?? null;
    area.addEventListener('change', () => ($('[data-co-tot]', form).innerHTML = totals(fee())));
    const steps = $$('.co-steps li', root);
    form.addEventListener('focusin', (e) => {
      const i = $$('.co-sec', form).indexOf(e.target.closest('.co-sec'));
      if (i >= 0) steps.forEach((s, k) => s.classList.toggle('on', k <= i));
    });
    const check = (el) => {
      const box = el.closest('.field');
      const v = el.value.trim();
      let msg = '';
      if (el.required && !v) msg = el.name === 'area' ? 'Choose your region.' : `Enter your ${box.querySelector('label').textContent.toLowerCase()}.`;
      else if (el.name === 'phone' && v.replace(/\D/g, '').length < 7) msg = 'Enter a mobile number we can reach.';
      else if (el.name === 'email' && v && !/^\S+@\S+\.\S+$/.test(v)) msg = 'That email does not look right.';
      box.classList.toggle('has-err', !!msg);
      $('.err', box).textContent = msg;
      el.setAttribute('aria-invalid', String(!!msg));
      return !msg;
    };
    form.addEventListener('focusout', (e) => e.target.matches('.input, .select') && e.target.closest('.has-err') && check(e.target));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = $$('.input, .select', form).filter((el) => !check(el));
      if (bad.length) return (bad[0].focus(), bad[0].scrollIntoView({ block: 'center', behavior: 'smooth' }));
      const btn = $('button[type="submit"]', form);
      btn.classList.add('is-busy');
      btn.innerHTML = '<span class="spin"></span> Placing your order';
      const d = Object.fromEntries(new FormData(form));
      state.order = { number: '#1042', first: d.name.trim().split(/\s+/)[0], area: D.areas.find((a) => String(a.id) === d.area).name, fee: fee(), lines: cart.lines.map((l) => ({ ...l })), sub: cart.subtotal(), placed: true };
      setTimeout(() => (cart.clear(), go('order')), 900);
    });
  }
  page({ name: 'checkout', match: (n) => (n === 'checkout' ? {} : null), title: () => 'Checkout', html: checkoutHtml, mount: mountCheckout });

  /* ---------- order placed / tracking ---------- */
  const STEPS = ['Order placed', 'Confirmed', 'On its way', 'Delivered'];
  const sample = () => ({ number: '#1042', first: 'Nour', area: 'Saida', fee: 200, sample: true, lines: App.sampleLines() });
  const orderHtml = () => {
    const o = state.order ?? sample();
    const sub = o.sub ?? o.lines.reduce((n, l) => n + price(prod(l.slug)).now * l.qty, 0);
    return `<div class="wrap od">
      <div class="od-top">
        <span class="od-check" aria-hidden="true"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="30"/><path d="m20 33 8 8 16-18"/></svg></span>
        <p class="eyebrow">Order ${esc(o.number)}</p>
        <h1 class="d2" data-rv="lines">${lines(`Thank you, <em>${esc(o.first)}.</em>`)}</h1>
        <p class="lead">Your order is placed. We will call or WhatsApp you to confirm it, then deliver to ${esc(o.area)}. You pay in cash when it arrives.</p>
        ${o.sample ? '<p class="mock-note">Mockup note: a sample order. Place one through the checkout to see your own.</p>' : ''}
      </div>
      <ol class="od-steps" aria-label="Order progress">${STEPS.map((s, i) => `<li class="${i === 0 ? 'done' : ''}"><i></i><span>${s}</span>${i === 0 ? '<em>Today</em><span class="sr">current step</span>' : ''}</li>`).join('')}</ol>
      <div class="od-in">
        <section class="co-card"><h2 class="d4">What you ordered</h2><ul class="sls">${sumLines(o.lines)}</ul>
          <dl class="tot"><div><dt>Subtotal</dt><dd class="num">${money(sub)}</dd></div><div><dt>Delivery · ${esc(o.area)}</dt><dd class="num">${money(o.fee)}</dd></div><div class="tot-sum"><dt>To pay on delivery</dt><dd class="num">${money(sub + o.fee)}</dd></div></dl></section>
        <aside class="od-side"><div class="od-box">${icon('truck')}<p class="d4">What happens next</p><p class="muted">We confirm by phone, then hand the order to the courier. This page updates at every step, so keep the link.</p></div><div class="od-box">${icon('swap')}<p class="d4">Wrong size?</p><p class="muted">Exchanges are easy. Message us and we swap it.</p></div><a class="btn btn-out btn-block" href="#home">Continue shopping</a></aside>
      </div>
    </div>`;
  };
  page({ name: 'order', match: (n) => (n === 'order' ? {} : null), title: () => 'Order placed', html: orderHtml, mount: (root) => requestAnimationFrame(() => setTimeout(() => $('.od', root)?.classList.add('go'), 250)) });
})();
