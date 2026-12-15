import type { Home } from '../../data/types.ts';

/**
 * What the sale strip on the home page says. Percent offers rank before amount offers (a 10% and a
 * $20 are not comparable by their numbers), the biggest of its kind wins, and the order offer is the
 * biggest one. Promotions that target nothing never reach here (the API leaves them out).
 */
export function bestOffers(promos: Home['promotions']): { item: Home['promotions'][number] | undefined; offer: Home['promotions'][number] | undefined } {
  const top = (list: Home['promotions']) => list.reduce<Home['promotions'][number] | undefined>((best, p) => (!best || p.value > best.value ? p : best), undefined);
  const pieces = promos.filter((p) => p.kind !== 'order_amount');
  return { item: top(pieces.filter((p) => p.kind === 'percent')) ?? top(pieces), offer: top(promos.filter((p) => p.kind === 'order_amount')) };
}
