/** Query keys, one block per area, so a change refreshes exactly what it affects (plan section 8). */
export const qk = {
  orders: {
    all: ['orders'] as const,
    list: (f: object) => ['orders', 'list', f] as const,
    detail: (id: number) => ['orders', 'detail', id] as const,
    counts: ['orders', 'counts'] as const,
    newCount: ['orders', 'new-count'] as const,
  },
  customers: {
    all: ['customers'] as const,
    list: (f: object) => ['customers', 'list', f] as const,
    detail: (id: number) => ['customers', 'detail', id] as const,
  },
  products: {
    all: ['products'] as const,
    list: (f: object) => ['products', 'list', f] as const,
    detail: (id: number) => ['products', 'detail', id] as const,
    picker: (q: string) => ['products', 'picker', q] as const,
  },
  categories: ['categories'] as const,
  sizeSets: ['size-sets'] as const,
  sizeCharts: ['size-charts'] as const,
  promotions: {
    all: ['promotions'] as const,
    list: (f: object) => ['promotions', 'list', f] as const,
    detail: (id: number) => ['promotions', 'detail', id] as const,
  },
  codes: { all: ['codes'] as const, list: (f: object) => ['codes', 'list', f] as const },
  loyalty: { rules: ['loyalty', 'rules'] as const, campaigns: ['loyalty', 'campaigns'] as const },
  delivery: ['delivery-areas'] as const,
  slides: ['home-slides'] as const,
  pages: { all: ['pages'] as const, detail: (id: number) => ['pages', 'detail', id] as const },
  settings: ['settings'] as const,
  staff: { all: ['staff'] as const, detail: (id: number) => ['staff', 'detail', id] as const },
  activity: (f: object) => ['activity', f] as const,
  reports: { all: ['reports'] as const, overview: (f: object) => ['reports', 'overview', f] as const, named: (name: string, f: object) => ['reports', name, f] as const },
};
