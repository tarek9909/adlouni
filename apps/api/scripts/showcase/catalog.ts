/**
 * DEV ONLY: the demo catalogue used by seed-showcase.ts. Products are invented; photos are
 * free-licence Unsplash images (unsplash.com/license) referenced by their photo id, and are
 * meant to be replaced by the client's own pictures before launch.
 */

export type SizeSetName = 'Clothing' | 'Women' | 'Waist' | 'One size';
export type ChartName = 'Tops' | 'Bottoms' | 'Dresses' | null;

export interface DemoColour {
  name: string;
  hex: string;
  /** Unsplash photo ids (without the "photo-" prefix), shown for this colour */
  photos: string[];
}

export interface DemoProduct {
  title: string;
  cat: string; // category slug
  sizeSet: SizeSetName;
  /** sizes offered; defaults to the whole set */
  sizes?: string[];
  chart?: ChartName;
  price: number; // USD
  cost: number; // USD
  description: string;
  fabricCare: string;
  colours: DemoColour[];
  featured?: boolean;
  /** days before today it went on sale (drives "New in" and which orders can contain it) */
  publishedDaysAgo: number;
  /** relative sales weight */
  pop: number;
  status?: 'published' | 'draft' | 'hidden';
}

export const CATEGORIES: Array<{ slug: string; name: string; cover: string }> = [
  { slug: 'hoodies', name: 'Hoodies & Sweatshirts', cover: '1556821840-3a63f95609a7' },
  { slug: 't-shirts', name: 'T-shirts', cover: '1581655353564-df123a1eb820' },
  { slug: 'shirts', name: 'Shirts', cover: '1740711152088-88a009e877bb' },
  { slug: 'knitwear', name: 'Knitwear', cover: '1773747310662-e7cc9e681226' },
  { slug: 'jackets', name: 'Jackets & Coats', cover: '1551028719-00167b16eac5' },
  { slug: 'trousers', name: 'Trousers & Jeans', cover: '1602293589930-45aad59ba3ab' },
  { slug: 'dresses', name: 'Dresses', cover: '1763604996066-73160867c1fc' },
  { slug: 'accessories', name: 'Accessories', cover: '1457545195570-67f207084966' },
];

export const SLIDE_PHOTOS = {
  winter: '1441984904996-e0b6ba687e04',
  sale: '1483985988355-763728e1935b',
  knit: '1603400521630-9f2de124b33b',
};

const COTTON = 'Machine wash cold, inside out, with similar colours. Do not tumble dry. Iron on low.';
const WOOL = 'Hand wash cold or dry clean. Dry flat in shape. Do not wring.';
const LEATHER = 'Professional leather clean only. Keep away from direct heat. Condition twice a year.';

export const PRODUCTS: DemoProduct[] = [
  /* ------------------------------ hoodies ------------------------------ */
  {
    title: 'Heavyweight Pullover Hoodie',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 49, cost: 17, featured: true, publishedDaysAgo: 140, pop: 10,
    description: 'Our best-selling hoodie in a dense 400 gsm brushed-back fleece. Relaxed through the body with a double-layer hood, a roomy kangaroo pocket and ribbed cuffs that keep their shape wash after wash.',
    fabricCare: `80% cotton, 20% polyester fleece, 400 gsm. ${COTTON}`,
    colours: [
      { name: 'Grey Marl', hex: '#9A9A98', photos: ['1556821840-3a63f95609a7'] },
      { name: 'Black', hex: '#1B1B1B', photos: ['1579572331145-5e53b299c64e'] },
      { name: 'Off-White', hex: '#EEEBE3', photos: ['1601063476271-a159c71ab0b3', '1615397587950-3cbb55f95b77'] },
    ],
  },
  {
    title: 'Washed Oversized Hoodie',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 55, cost: 20, publishedDaysAgo: 60, pop: 6,
    description: 'Garment-washed for a lived-in feel from day one. Dropped shoulders, a boxy oversized cut and a slightly cropped hem that sits well over wide trousers.',
    fabricCare: `100% cotton French terry, 360 gsm. ${COTTON}`,
    colours: [{ name: 'Mocha', hex: '#7B5E4A', photos: ['1578768079052-aa76e52ff62e'] }],
  },
  {
    title: 'Garden Club Graphic Hoodie',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 52, cost: 19, publishedDaysAgo: 34, pop: 5,
    description: 'Soft sage fleece with a hand-drawn butterfly print on the chest. Regular fit, lined hood and a front pouch pocket.',
    fabricCare: `70% cotton, 30% polyester. Wash inside out to protect the print. ${COTTON}`,
    colours: [{ name: 'Sage', hex: '#8FA37E', photos: ['1685354218016-3899c9ef79ad', '1685354217981-26c14a211bf8'] }],
  },
  {
    title: 'Skull Graphic Hoodie',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 45, cost: 16, publishedDaysAgo: 95, pop: 3,
    description: 'A bold mustard hoodie with a hand-drawn skull print on the back. Midweight fleece, regular fit and a lined hood.',
    fabricCare: `65% cotton, 35% polyester. ${COTTON}`,
    colours: [{ name: 'Mustard', hex: '#D9A520', photos: ['1609873814058-a8928924184a'] }],
  },
  {
    title: 'Rose Fleece Hoodie',
    cat: 'hoodies', sizeSet: 'Women', chart: 'Tops',
    price: 47, cost: 17, publishedDaysAgo: 48, pop: 5,
    description: 'Cosy dusty-pink fleece with a slightly cropped, relaxed fit. Brushed inside for warmth and finished with tonal drawcords.',
    fabricCare: `80% cotton, 20% polyester. ${COTTON}`,
    colours: [{ name: 'Dusty Rose', hex: '#D8A1A6', photos: ['1565693413579-8ff3fdc1b03b'] }],
  },
  {
    title: 'Classic Crewneck Sweatshirt',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 39, cost: 13, publishedDaysAgo: 120, pop: 7,
    description: 'The everyday crew in a bright, cheerful tangerine. Ribbed collar, cuffs and hem, and a soft loopback inside.',
    fabricCare: `100% cotton loopback, 330 gsm. ${COTTON}`,
    colours: [{ name: 'Tangerine', hex: '#E0703A', photos: ['1578587018452-892bacefd3f2'] }],
  },
  {
    title: 'Loopback Sweatshirt',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 42, cost: 15, featured: true, publishedDaysAgo: 12, pop: 6,
    description: 'New for winter: a buttery-yellow crew with a relaxed shoulder and a heavier loopback cotton that softens with every wash.',
    fabricCare: `100% organic cotton. ${COTTON}`,
    colours: [{ name: 'Butter Yellow', hex: '#E9C65A', photos: ['1774128089578-62b9454c0697', '1774128089568-ba8f09b92abe', '1774413511106-f8da577d4eaf'] }],
  },

  /* ------------------------------ t-shirts ----------------------------- */
  {
    title: 'Essential Crew Tee',
    cat: 't-shirts', sizeSet: 'Clothing', chart: 'Tops',
    price: 18, cost: 5, featured: true, publishedDaysAgo: 150, pop: 12,
    description: 'The tee you reach for every morning. Mid-weight combed cotton, a clean crew neck that does not stretch out, and a regular fit that works on its own or layered.',
    fabricCare: `100% combed cotton, 180 gsm. ${COTTON}`,
    colours: [
      { name: 'White', hex: '#F7F7F5', photos: ['1581655353564-df123a1eb820', '1521572163474-6864f9cf17ab'] },
      { name: 'Black', hex: '#161616', photos: ['1618354691373-d851c5c3a990'] },
    ],
  },
  {
    title: 'Organic Cotton Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 22, cost: 7, publishedDaysAgo: 80, pop: 6,
    description: 'Grown without pesticides and knitted into a smooth single jersey. A slightly boxy cut with a dropped shoulder.',
    fabricCare: `100% GOTS-certified organic cotton. ${COTTON}`,
    colours: [
      { name: 'Pistachio', hex: '#B9CDA5', photos: ['1759572095329-1dcf9522762b'] },
      { name: 'Black', hex: '#1A1A1A', photos: ['1759572095384-1a7e646d0d4f'] },
    ],
  },
  {
    title: 'Garment-Dyed Pocket Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 20, cost: 6, publishedDaysAgo: 100, pop: 4,
    description: 'Dyed after sewing for a soft, slightly faded colour that is different on every piece. Chest pocket and a relaxed fit.',
    fabricCare: `100% cotton. Colour may transfer in the first washes. ${COTTON}`,
    colours: [{ name: 'Lilac', hex: '#C9A3D6', photos: ['1622470953794-aa9c70b0fb9d'] }],
  },
  {
    title: 'Supima Premium Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 26, cost: 9, publishedDaysAgo: 70, pop: 5,
    description: 'Long-staple Supima cotton gives this tee a silky hand and a subtle sheen. Slim but not tight, with a slightly longer body.',
    fabricCare: `100% Supima cotton, 160 gsm. ${COTTON}`,
    colours: [{ name: 'Optic White', hex: '#FBFBFA', photos: ['1778671394516-8270eac13c42', '1722310752951-4d459d28c678'] }],
  },
  {
    title: 'Washed Heavy Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 19, cost: 6, publishedDaysAgo: 110, pop: 5,
    description: 'A thick 240 gsm tee with a stone-wash finish and a wide ribbed collar. Built to last for years.',
    fabricCare: `100% cotton, 240 gsm. ${COTTON}`,
    colours: [{ name: 'Forest Green', hex: '#3F6B4E', photos: ['1633966887768-64f9a867bdba', '1523381294911-8d3cead13475'] }],
  },
  {
    title: 'Lucky Cat Graphic Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 21, cost: 6, publishedDaysAgo: 40, pop: 4,
    description: 'A playful retro lucky-cat print on a soft sand-coloured tee. Printed locally with water-based inks.',
    fabricCare: `100% cotton. Wash inside out. ${COTTON}`,
    colours: [{ name: 'Sand', hex: '#E8DCC8', photos: ['1576566588028-4147f3842f27'] }],
  },
  {
    title: 'Everyday Long-Sleeve Tee',
    cat: 't-shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 24, cost: 8, publishedDaysAgo: 45, pop: 6,
    description: 'Same comfortable jersey as our Essential Tee, with long sleeves and ribbed cuffs. The perfect layering piece for cooler evenings.',
    fabricCare: `100% cotton, 200 gsm. ${COTTON}`,
    colours: [
      { name: 'White', hex: '#F5F5F2', photos: ['1620799140408-edc6dcb6d633'] },
      { name: 'Black', hex: '#141414', photos: ['1618354691551-44de113f0164'] },
    ],
  },

  /* ------------------------------- shirts ------------------------------ */
  {
    title: 'Relaxed Linen Shirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 45, cost: 16, featured: true, publishedDaysAgo: 130, pop: 7,
    description: 'Breathable European linen in a relaxed fit with a camp collar. Gets softer every time you wash it.',
    fabricCare: `100% linen. Machine wash 30°C. Iron while damp, or wear it creased.`,
    colours: [
      { name: 'Navy', hex: '#2F3E5C', photos: ['1740711152088-88a009e877bb', '1713881649391-a1c8ddaf83cd'] },
      { name: 'White', hex: '#F8F8F6', photos: ['1713881587420-113c1c43e28a', '1713881676551-b16f22ce4719'] },
    ],
  },
  {
    title: 'Oxford Button-Down Shirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 39, cost: 13, publishedDaysAgo: 115, pop: 5,
    description: 'A wardrobe classic in a sturdy oxford weave. Button-down collar, single chest pocket and a curved hem you can wear in or out.',
    fabricCare: `100% cotton oxford. ${COTTON}`,
    colours: [
      { name: 'Sky Blue', hex: '#A9C4E2', photos: ['1598032895397-b9472444bf93'] },
      { name: 'Tan', hex: '#C2A47E', photos: ['1776838103951-993ff1ffc916'] },
    ],
  },
  {
    title: 'Brushed Flannel Overshirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 44, cost: 15, featured: true, publishedDaysAgo: 30, pop: 7,
    description: 'Heavy brushed flannel that works as a shirt or a light jacket. Two flap pockets and a boxy fit for layering over a hoodie.',
    fabricCare: `100% cotton flannel, 280 gsm. ${COTTON}`,
    colours: [
      { name: 'Grey Check', hex: '#A7A7A3', photos: ['1782226728289-f81457b760f5', '1782227286076-4f5153a8cdac'] },
      { name: 'Black Check', hex: '#2E2E30', photos: ['1611312449412-6cefac5dc3e4'] },
    ],
  },
  {
    title: 'Buffalo Check Shirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 42, cost: 14, publishedDaysAgo: 55, pop: 4,
    description: 'Bold red and black check in a soft twill. A regular fit with a button-down front and a single chest pocket.',
    fabricCare: `100% cotton twill. ${COTTON}`,
    colours: [{ name: 'Red / Black', hex: '#A52A2A', photos: ['1613332658633-551aef234b70', '1588795904317-2f4ab1a0a852'] }],
  },
  {
    title: 'Washed Denim Shirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 48, cost: 17, publishedDaysAgo: 90, pop: 4,
    description: 'Mid-blue denim, washed soft. Pearl snap buttons, two chest pockets and a slightly fitted body.',
    fabricCare: `100% cotton denim, 7 oz. Wash inside out on its own the first time.`,
    colours: [{ name: 'Mid Blue', hex: '#5E7FA8', photos: ['1608147152875-b0eb0c53d491'] }],
  },

  /* ------------------------------ knitwear ----------------------------- */
  {
    title: 'Cable-Knit Jumper',
    cat: 'knitwear', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 58, cost: 21, publishedDaysAgo: 75, pop: 6,
    description: 'A timeless fisherman-style jumper with chunky cables down the front and sleeves. Warm without being heavy.',
    fabricCare: `60% cotton, 40% wool. ${WOOL}`,
    colours: [{ name: 'Ivory', hex: '#EEE9DF', photos: ['1574201635302-388dd92a4c3f'] }],
  },
  {
    title: 'Chunky Rib Sweater',
    cat: 'knitwear', sizeSet: 'Women', chart: 'Tops',
    price: 64, cost: 24, featured: true, publishedDaysAgo: 20, pop: 6,
    description: 'An oversized rib-knit sweater in warm autumn tones. Dropped shoulders and a slouchy turtle-free neck.',
    fabricCare: `50% merino wool, 50% acrylic. ${WOOL}`,
    colours: [
      { name: 'Rust', hex: '#B5532E', photos: ['1773747203295-dc002c421c33'] },
      { name: 'Chestnut', hex: '#7A4E32', photos: ['1773747310662-e7cc9e681226'] },
    ],
  },
  {
    title: 'Nordic Pattern Cardigan',
    cat: 'knitwear', sizeSet: 'Women', chart: 'Tops',
    price: 69, cost: 26, publishedDaysAgo: 25, pop: 5,
    description: 'Hand-finished cardigan with a traditional Nordic yoke. Horn-look buttons and two patch pockets.',
    fabricCare: `70% wool, 30% nylon. ${WOOL}`,
    colours: [
      { name: 'Burgundy', hex: '#6E2B35', photos: ['1758981400268-1181291b9503'] },
      { name: 'Rose', hex: '#C98C8E', photos: ['1758981400298-78cd18eb6793'] },
    ],
  },
  {
    title: 'Fluffy Mohair-Blend Cardigan',
    cat: 'knitwear', sizeSet: 'Women', chart: 'Tops',
    price: 59, cost: 22, publishedDaysAgo: 65, pop: 4,
    description: 'Cloud-soft brushed knit with a relaxed V-neck. Layer it over a slip dress or a simple tee.',
    fabricCare: `30% mohair, 40% acrylic, 30% polyamide. ${WOOL}`,
    colours: [
      { name: 'Cream', hex: '#EFE6D2', photos: ['1773747310674-b42a55d72003'] },
      { name: 'Lemon', hex: '#EAD16A', photos: ['1610288311735-39b7facbd095'] },
    ],
  },
  {
    title: 'Daisy Jacquard Sweater',
    cat: 'knitwear', sizeSet: 'Women', sizes: ['XS', 'S', 'M', 'L'], chart: 'Tops',
    price: 54, cost: 20, publishedDaysAgo: 8, pop: 4,
    description: 'Just in: a soft green knit scattered with little white daisies. Crew neck and a cropped, boxy shape.',
    fabricCare: `100% cotton knit. Hand wash cold. Dry flat.`,
    colours: [{ name: 'Fern', hex: '#5C8A5A', photos: ['1760127537832-0bae1e09bfbb'] }],
  },

  /* ------------------------------ jackets ------------------------------ */
  {
    title: 'Classic Denim Jacket',
    cat: 'jackets', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 69, cost: 25, featured: true, publishedDaysAgo: 145, pop: 7,
    description: 'The trucker jacket, done right. Rigid 12 oz denim that breaks in beautifully, with chest flap pockets and metal shank buttons.',
    fabricCare: `100% cotton denim, 12 oz. Wash rarely, inside out, cold.`,
    colours: [{ name: 'Light Wash', hex: '#7FA0C6', photos: ['1611312449408-fcece27cdbb7', '1543076447-215ad9ba6923', '1527016021513-b09758b777bd'] }],
  },
  {
    title: 'Leather Biker Jacket',
    cat: 'jackets', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 189, cost: 82, featured: true, publishedDaysAgo: 100, pop: 4,
    description: 'Soft lambskin leather with an asymmetric zip, quilted shoulders and a fully lined body. A jacket you will wear for a decade.',
    fabricCare: `Shell 100% lambskin leather; lining 100% viscose. ${LEATHER}`,
    colours: [
      { name: 'Black', hex: '#141414', photos: ['1551028719-00167b16eac5', '1592158249887-ac6ae7921691'] },
      { name: 'Cognac', hex: '#8B5A2B', photos: ['1623854156816-4c4fc355ffc7', '1578198576866-7e0ba6078128'] },
    ],
  },
  {
    title: 'Suede-Touch Bomber Jacket',
    cat: 'jackets', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 89, cost: 33, publishedDaysAgo: 50, pop: 4,
    description: 'A clean bomber in a brushed suede-feel fabric. Ribbed collar, cuffs and hem, and a satin lining.',
    fabricCare: `100% polyester microsuede. Dry clean only.`,
    colours: [{ name: 'Tobacco', hex: '#8A6240', photos: ['1591047139829-d91aecb6caea'] }],
  },
  {
    title: 'Quilted Puffer Jacket',
    cat: 'jackets', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL', 'XXL'], chart: 'Tops',
    price: 119, cost: 44, featured: true, publishedDaysAgo: 28, pop: 7,
    description: 'Warm, light and water-repellent. Filled with recycled insulation, with a high collar, two zip pockets and an elasticated hem.',
    fabricCare: `Shell 100% recycled nylon; fill 100% recycled polyester. Machine wash cold, tumble dry low with a tennis ball.`,
    colours: [
      { name: 'Snow White', hex: '#F1F1EE', photos: ['1678884399113-0a2b079a31f5'] },
      { name: 'Gloss Black', hex: '#111111', photos: ['1769689387719-f11faac08cbe', '1769689388217-c3c8fec7099d'] },
    ],
  },
  {
    title: 'Belted Trench Coat',
    cat: 'jackets', sizeSet: 'Women', chart: 'Tops',
    price: 149, cost: 56, publishedDaysAgo: 85, pop: 4,
    description: 'Double-breasted cotton gabardine with a storm flap, a removable belt and buckled cuffs. Mid-length to cover up on rainy days.',
    fabricCare: `100% cotton gabardine, water-repellent finish. Dry clean only.`,
    colours: [{ name: 'Camel', hex: '#B8915F', photos: ['1676716105765-e19fe6a01851', '1633821879282-0c4e91f96232', '1589400445193-c881a4b0b38a'] }],
  },
  {
    title: 'Wool-Blend Overcoat',
    cat: 'jackets', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 165, cost: 62, publishedDaysAgo: 18, pop: 4,
    description: 'A single-breasted overcoat cut long and straight, in a dense wool blend that keeps the cold out. Notch lapels and a half lining.',
    fabricCare: `70% wool, 30% polyamide. ${WOOL}`,
    colours: [
      { name: 'Chocolate', hex: '#5A3E2B', photos: ['1539533113208-f6df8cc8b543', '1608635680046-aebf91c1a9c8'] },
      { name: 'Camel', hex: '#A98157', photos: ['1619603364904-c0498317e145', '1619603364937-8d7af41ef206'] },
    ],
  },

  /* ------------------------------ trousers ----------------------------- */
  {
    title: 'Straight-Leg Jeans',
    cat: 'trousers', sizeSet: 'Waist', chart: 'Bottoms',
    price: 59, cost: 21, featured: true, publishedDaysAgo: 150, pop: 9,
    description: 'Our signature five-pocket jean with a mid rise and a straight leg. Non-stretch 13 oz denim with a clean mid-blue wash.',
    fabricCare: `100% cotton denim, 13 oz. Wash inside out, cold. Hang to dry.`,
    colours: [{ name: 'Mid Blue', hex: '#5D7FAD', photos: ['1602293589930-45aad59ba3ab', '1714143136372-ddaf8b606da7', '1624378439575-d8705ad7ae80'] }],
  },
  {
    title: 'Slim Black Jeans',
    cat: 'trousers', sizeSet: 'Waist', chart: 'Bottoms',
    price: 59, cost: 21, publishedDaysAgo: 125, pop: 7,
    description: 'A slim, tapered jean in a deep black that holds its colour. A touch of stretch for comfort all day.',
    fabricCare: `98% cotton, 2% elastane. Wash inside out, cold, with dark colours.`,
    colours: [{ name: 'Jet Black', hex: '#121212', photos: ['1718252540617-6ecda2b56b57', '1718252540511-e958742e4165'] }],
  },
  {
    title: 'Pleated Wide Trousers',
    cat: 'trousers', sizeSet: 'Waist', sizes: ['28', '30', '32', '34', '36'], chart: 'Bottoms',
    price: 55, cost: 19, publishedDaysAgo: 60, pop: 5,
    description: 'Front pleats, a high waist and a relaxed wide leg that drapes well. Dress them up with a shirt or down with a tee.',
    fabricCare: `65% polyester, 33% viscose, 2% elastane. Machine wash 30°C.`,
    colours: [{ name: 'Stone', hex: '#CDBA9A', photos: ['1791573391881-98b6b072e7ff', '1788380945240-6a630ade7d2e'] }],
  },
  {
    title: 'Utility Cargo Pants',
    cat: 'trousers', sizeSet: 'Waist', sizes: ['28', '30', '32', '34', '36'], chart: 'Bottoms',
    price: 62, cost: 22, publishedDaysAgo: 70, pop: 5,
    description: 'Rugged cotton ripstop with six pockets, articulated knees and adjustable hems. Built for the weekend.',
    fabricCare: `100% cotton ripstop. ${COTTON}`,
    colours: [{ name: 'Khaki Brown', hex: '#7D6A4F', photos: ['1511794322962-129ddbd0af38'] }],
  },
  {
    title: 'Drawstring Cargo Joggers',
    cat: 'trousers', sizeSet: 'Women', sizes: ['XS', 'S', 'M', 'L'], chart: 'Bottoms',
    price: 48, cost: 16, publishedDaysAgo: 22, pop: 5,
    description: 'Soft cotton joggers with cargo pockets, a drawstring waist and elastic cuffs. Pastel colours for an easy, relaxed look.',
    fabricCare: `95% cotton, 5% elastane. ${COTTON}`,
    colours: [
      { name: 'Bubblegum', hex: '#E89BB8', photos: ['1789110520495-8f1b8545c0ff'] },
      { name: 'Lavender', hex: '#B9A6D6', photos: ['1789110520465-efc5ff05c95e'] },
    ],
  },
  {
    title: 'Tailored Wide-Leg Trousers',
    cat: 'trousers', sizeSet: 'Women', chart: 'Bottoms',
    price: 65, cost: 23, publishedDaysAgo: 90, pop: 4,
    description: 'Crisp white trousers with a high waist, pressed creases and a floor-skimming wide leg.',
    fabricCare: `70% viscose, 30% linen. Machine wash 30°C. Iron medium.`,
    colours: [{ name: 'Ivory', hex: '#F4F1E8', photos: ['1603344797033-f0f4f587ab60', '1762343944554-91892ab6d46b'] }],
  },

  /* ------------------------------- dresses ----------------------------- */
  {
    title: 'Linen Slip Sundress',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 72, cost: 26, featured: true, publishedDaysAgo: 140, pop: 6,
    description: 'A light, airy linen dress with thin adjustable straps and a softly flared midi skirt.',
    fabricCare: `100% linen. Machine wash 30°C. Iron while damp.`,
    colours: [{ name: 'Powder Blue', hex: '#A9C3DD', photos: ['1763604996066-73160867c1fc', '1763604996042-d5ac7b72ead4'] }],
  },
  {
    title: 'Floral Tea Dress',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 68, cost: 24, publishedDaysAgo: 130, pop: 5,
    description: 'A romantic midi dress in a small floral print, with puff sleeves, a smocked bodice and a tiered skirt.',
    fabricCare: `100% viscose. Hand wash cold. Do not tumble dry.`,
    colours: [{ name: 'Rose Print', hex: '#C55B5B', photos: ['1762154057377-cc9d3dd6900c', '1502868354157-ec2edd2a1651'] }],
  },
  {
    title: 'Sleeveless Sun Dress',
    cat: 'dresses', sizeSet: 'Women', sizes: ['XS', 'S', 'M', 'L'], chart: 'Dresses',
    price: 58, cost: 20, publishedDaysAgo: 135, pop: 4,
    description: 'Bright, simple and easy to wear: a sleeveless cotton dress with a round neck and an A-line skirt.',
    fabricCare: `100% cotton poplin. ${COTTON}`,
    colours: [{ name: 'Sunflower', hex: '#F2C230', photos: ['1609695813802-3c443be34359'] }],
  },
  {
    title: 'Satin Maxi Dress',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 95, cost: 36, featured: true, publishedDaysAgo: 40, pop: 4,
    description: 'Fluid satin cut on the bias, with long sleeves and a floor-length skirt. For weddings, engagements and evenings out.',
    fabricCare: `100% polyester satin. Hand wash cold or dry clean.`,
    colours: [{ name: 'Emerald', hex: '#2F6B4F', photos: ['1685703203919-0c2cfc893c60', '1609357605129-26f69add5d6e'] }],
  },
  {
    title: 'Red Evening Gown',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 110, cost: 42, publishedDaysAgo: 15, pop: 3,
    description: 'A show-stopping red maxi with a fitted bodice and a flowing chiffon skirt. Fully lined.',
    fabricCare: `Shell 100% polyester chiffon; lining 100% polyester. Dry clean only.`,
    colours: [{ name: 'Scarlet', hex: '#B3202A', photos: ['1783881210991-fe3c3c5759cd', '1761848572182-ae73d6f1cf7a'] }],
  },
  {
    title: 'Cotton Gauze Maxi Dress',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 79, cost: 28, publishedDaysAgo: 120, pop: 4,
    description: 'Breezy double-gauze cotton in a long, relaxed shape with a V-neck and side pockets.',
    fabricCare: `100% cotton double gauze. ${COTTON}`,
    colours: [{ name: 'White', hex: '#F7F5EF', photos: ['1766365350371-655edd36e7b8', '1766365350485-72904d0529a7'] }],
  },
  {
    title: 'Printed Wrap Dress',
    cat: 'dresses', sizeSet: 'Women', chart: 'Dresses',
    price: 74, cost: 27, publishedDaysAgo: 5, pop: 3,
    description: 'New this week: a flattering wrap dress in a bold floral print, with a tie waist and a front slit.',
    fabricCare: `100% viscose crepe. Hand wash cold.`,
    colours: [{ name: 'Floral', hex: '#C2603F', photos: ['1759992878336-a5dd342ea245'] }],
  },

  /* ---------------------------- accessories ---------------------------- */
  {
    title: 'Ribbed Knit Beanie',
    cat: 'accessories', sizeSet: 'One size',
    price: 16, cost: 4, publishedDaysAgo: 40, pop: 6,
    description: 'A snug ribbed beanie with a deep turn-up. Warm, soft and not itchy.',
    fabricCare: `100% acrylic. Hand wash cold.`,
    colours: [
      { name: 'Black', hex: '#151515', photos: ['1618354691792-d1d42acfd860'] },
      { name: 'Burnt Orange', hex: '#D16A2A', photos: ['1511500118080-275313ec90a1'] },
    ],
  },
  {
    title: 'Lambswool Scarf',
    cat: 'accessories', sizeSet: 'One size',
    price: 29, cost: 9, publishedDaysAgo: 35, pop: 4,
    description: 'A generous scarf in soft lambswool, with fringed ends. 180 × 30 cm.',
    fabricCare: `100% lambswool. ${WOOL}`,
    colours: [
      { name: 'Grey Mix', hex: '#9C9E9A', photos: ['1457545195570-67f207084966'] },
      { name: 'Bottle Green', hex: '#2E5D45', photos: ['1643312892626-80632ef6d7dc'] },
    ],
  },
  {
    title: 'Canvas Tote Bag',
    cat: 'accessories', sizeSet: 'One size',
    price: 19, cost: 5, publishedDaysAgo: 150, pop: 5,
    description: 'Heavy natural canvas with long handles and an inner pocket. Fits a laptop, groceries or a beach towel.',
    fabricCare: `100% cotton canvas, 12 oz. Spot clean or wash cold.`,
    colours: [{ name: 'Natural', hex: '#E5DCC8', photos: ['1544816155-12df9643f363', '1574365569389-a10d488ca3fb'] }],
  },
  {
    title: 'Leather Shopper Tote',
    cat: 'accessories', sizeSet: 'One size',
    price: 129, cost: 52, publishedDaysAgo: 30, pop: 2,
    description: 'Smooth full-grain leather with a magnetic closure and a zipped inside pocket. Softens and darkens beautifully with age.',
    fabricCare: `100% full-grain cowhide leather. ${LEATHER}`,
    colours: [{ name: 'Black', hex: '#161616', photos: ['1578237493287-8d4d2b03591a'] }],
  },
  {
    title: 'Cotton Twill Cap',
    cat: 'accessories', sizeSet: 'One size',
    price: 22, cost: 6, publishedDaysAgo: 110, pop: 5,
    description: 'A six-panel cap in washed cotton twill with a curved peak and an adjustable strap.',
    fabricCare: `100% cotton twill. Spot clean.`,
    colours: [
      { name: 'White', hex: '#F4F4F2', photos: ['1691256676359-20e5c6d4bc92', '1588850561407-ed78c282e89b'] },
      { name: 'Grey', hex: '#8F9296', photos: ['1521369909029-2afed882baee'] },
      { name: 'Yellow', hex: '#F0C93A', photos: ['1645266729222-17cd32e06fd0'] },
    ],
  },
  {
    title: 'Leather Belt',
    cat: 'accessories', sizeSet: 'One size',
    price: 35, cost: 11, publishedDaysAgo: 100, pop: 3,
    description: 'Full-grain leather belt with a brushed metal buckle. 3.5 cm wide; cut to fit in store on request.',
    fabricCare: `100% leather. ${LEATHER}`,
    colours: [{ name: 'Tan', hex: '#9C6B3E', photos: ['1624222247344-550fb60583dc', '1705493655920-20c572928501'] }],
  },

  /* ------------------------ not on sale (dashboard) ------------------------ */
  {
    title: 'Corduroy Overshirt',
    cat: 'shirts', sizeSet: 'Clothing', sizes: ['S', 'M', 'L', 'XL'], chart: 'Tops',
    price: 54, cost: 19, publishedDaysAgo: 0, pop: 0, status: 'draft',
    description: 'Coming soon: an 8-wale corduroy overshirt with two chest pockets. Photos to follow.',
    fabricCare: `100% cotton corduroy. ${COTTON}`,
    colours: [
      { name: 'Olive', hex: '#6B6F4E', photos: [] },
      { name: 'Camel', hex: '#B08856', photos: [] },
    ],
  },
  {
    title: 'Graphic Slogan Hoodie',
    cat: 'hoodies', sizeSet: 'Clothing', sizes: ['M', 'L', 'XL'], chart: 'Tops',
    price: 44, cost: 15, publishedDaysAgo: 105, pop: 2, status: 'hidden',
    description: 'Black hoodie with a hand-lettered slogan on the chest. Hidden while we wait for the next print run.',
    fabricCare: `80% cotton, 20% polyester. ${COTTON}`,
    colours: [{ name: 'Black', hex: '#161616', photos: ['1680292783974-a9a336c10366'] }],
  },
];

/** every Unsplash photo id the seed needs */
export function allPhotoIds(): string[] {
  const s = new Set<string>(Object.values(SLIDE_PHOTOS));
  for (const c of CATEGORIES) s.add(c.cover);
  for (const p of PRODUCTS) for (const c of p.colours) for (const id of c.photos) s.add(id);
  return [...s];
}
