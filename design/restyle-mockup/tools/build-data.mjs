// Builds js/data.js for the mockup from the store's real seed catalogue.
// Run from the repo root:  node design/restyle-mockup/tools/build-data.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const seed = JSON.parse(readFileSync(new URL('apps/api/seed/catalog/products.json', root), 'utf8'));
const out = new URL('../js/data.js', import.meta.url);
const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// the eight pieces marked Featured on the live store (2026-12-06)
const featured = ['reversible-double-face-jacket', 'moncler-hybrid-down-jacket', 'dirossi-quarter-zip', 'boss-drawstring-chinos', 'prada-embossed-hoodie', 'boss-classic-hoodie', 'boss-outline-logo-sweatshirt', 'loro-piana-embroidered-logo-sweatshirt'];

// the client's model photos (img/life/NN.jpg), matched to the product and colour they show
const life = {
  'prada-woolen-sweatshirt': { Blue: ['11'], Burgundy: ['12'], Black: ['14'] },
  'wool-overcoat': { Black: ['13'] },
  'qp-hooded-track-set': { Navy: ['02', '07'] },
  'dirossi-quarter-zip': { Beige: ['03'] },
  'moncler-woolen-sweatshirt': { White: ['06'] },
  'hermes-graphic-sweatshirt': { White: ['08'] },
  'timberland-quarter-zip': { Green: ['01'] },
  'boss-drawstring-chinos': { Beige: ['04'] },
  'zara-drawstring-chinos': { 'Army Olive': ['10'] },
};

// category order and photos as on the live store; blurbs for four of them are the live carousel texts
const cats = [
  { name: 'Jackets', life: '13', blurb: 'Down, leather and wool, from Moncler, Loro Piana and more.' },
  { name: 'Sweatshirts', life: '05', blurb: 'Loro Piana, Boss, Prada, Loewe, Hermès and more.' },
  { name: 'Hoodies', life: null, blurb: 'Soft, heavy and easy to wear, from Boss and Prada.' },
  { name: 'Quarter-zips', life: '09', blurb: 'The smart layer for cooler days.' },
  { name: 'Pants', life: '10', blurb: 'Chinos, corduroy and tailored trousers.' },
  { name: 'Classics', life: '01', blurb: 'Quarter-zips and polos in generous sizes, up to 6XL.' },
  { name: 'Sets', life: '02', blurb: 'Matching track and lounge sets.' },
];

const products = seed.products.map((p) => {
  const colours = p.colours.map((c) => ({
    name: c.name,
    hex: c.hex,
    stock: c.stock,
    photos: c.photos.filter((f) => existsSync(new URL(`../img/products/${f}`, import.meta.url))).map((f) => `img/products/${f}`),
    life: (life[p.slug]?.[c.name] ?? []).map((n) => `img/life/${n}.jpg`),
  }));
  const left = colours.reduce((n, c) => n + Object.values(c.stock).reduce((a, b) => a + b, 0), 0);
  return { id: p.sheetNo, slug: p.slug, title: p.title, desc: p.description, cat: slugOf(p.category), price: p.priceCents, sizes: p.sizes, colours, featured: featured.includes(p.slug), soldOut: left === 0 };
});

const categories = cats.map((c) => {
  const slug = slugOf(c.name);
  const mine = products.filter((p) => p.cat === slug);
  const cover = mine.find((p) => !p.soldOut && p.colours[0]?.photos[0]) ?? mine[0];
  return { slug, name: c.name, count: mine.length, blurb: c.blurb, cover: cover.colours.find((x) => x.photos[0]).photos[0], life: c.life ? `img/life/${c.life}.jpg` : null };
});

const data = {
  store: { name: 'Adlouni Stores', email: 'AdlouniStore@gmail.com', topBar: 'Lebanese menswear since 1977' },
  // the four carousel slides on the live store
  slides: [
    { title: 'Jackets for winter', text: 'Down, leather and wool, from Moncler, Loro Piana and more.', button: 'Shop jackets', to: 'c-jackets' },
    { title: 'Signature sweatshirts', text: 'Loro Piana, Boss, Prada, Loewe, Hermès and more.', button: 'Shop sweatshirts', to: 'c-sweatshirts' },
    { title: 'Everyday hoodies', text: 'Soft, heavy and easy to wear, from Boss and Prada.', button: 'Shop hoodies', to: 'c-hoodies' },
    { title: 'Quarter-zips', text: 'The smart layer for cooler days.', button: 'Shop quarter-zips', to: 'c-quarter-zips' },
  ],
  // info pages that exist on the live store, with their current text
  pages: [
    { slug: 'delivery', title: 'Delivery', body: 'We deliver across our delivery areas. The fee depends on your area and is shown at checkout. Pay in cash when your order arrives.' },
    { slug: 'returns', title: 'Returns and exchanges', body: '[Write your return and exchange policy here.]' },
    { slug: 'size-guide', title: 'Size guide', body: 'Each product shows its own size chart when one is available.' },
    { slug: 'faqs', title: 'FAQs', faqs: [['Do I need an account?', 'No. Order with your name and phone number.'], ['How do I pay?', 'In cash when the order arrives.']] },
    { slug: 'contact', title: 'Contact', body: 'Message us on WhatsApp.' },
    { slug: 'privacy', title: 'Privacy', body: '[Write your privacy policy here.]' },
    { slug: 'terms', title: 'Terms', body: '[Write your terms here.]' },
  ],
  // the live store has no delivery regions yet: these are examples so the checkout can be shown
  areas: [
    { id: 1, name: 'Saida', fee: 200 },
    { id: 2, name: 'South Lebanon', fee: 300 },
    { id: 3, name: 'Beirut', fee: 400 },
    { id: 4, name: 'Mount Lebanon', fee: 400 },
    { id: 5, name: 'North Lebanon', fee: 500 },
    { id: 6, name: 'Bekaa', fee: 500 },
  ],
  categories,
  products,
};

writeFileSync(out, `/* Generated by tools/build-data.mjs from apps/api/seed/catalog/products.json. Do not edit by hand. */\nwindow.ADL = ${JSON.stringify(data)};\n`);
console.log(`${products.length} products, ${categories.length} categories, ${products.filter((p) => p.soldOut).length} sold out, ${products.filter((p) => p.featured).length} featured`);
