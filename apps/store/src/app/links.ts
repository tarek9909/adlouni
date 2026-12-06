import type { StoreConfig } from '../data/types.ts';

/** The About us info page, linked from the header, the menu and the footer. */
export const ABOUT = 'about-us';

/** Help pages linked from the menu and the footer, in this order. */
const HELP_PAGES = [
  { slug: 'delivery', label: 'Delivery' },
  { slug: 'returns', label: 'Returns & exchanges' },
  { slug: 'size-guide', label: 'Size help' },
  { slug: 'contact', label: 'Contact us' },
  { slug: 'faqs', label: 'FAQs' },
  { slug: 'privacy', label: 'Privacy' },
  { slug: 'terms', label: 'Terms' },
];

/**
 * Whether an info page exists, so no link leads to "Page not found". The page list comes with the
 * store config; a config without it (an older server) counts every page as there.
 */
export const hasPage = (cfg: StoreConfig | undefined, slug: string) => !!cfg && (!cfg.pages || cfg.pages.some((p) => p.slug === slug));

/** The help pages that exist; `only` picks a subset (the phone menu shows three). */
export const helpPages = (cfg: StoreConfig | undefined, only?: string[]) => HELP_PAGES.filter((p) => (!only || only.includes(p.slug)) && hasPage(cfg, p.slug));
