import { daysAgoIso } from '../../lib/format.ts';

/** What each kind of record is called: plural for the filter, singular for a row ("… order #12"). */
export const ENTITIES: Record<string, { plural: string; singular: string }> = {
  order: { plural: 'Orders', singular: 'order' },
  product: { plural: 'Products', singular: 'product' },
  category: { plural: 'Categories', singular: 'category' },
  size_set: { plural: 'Size sets', singular: 'size set' },
  size: { plural: 'Sizes', singular: 'size' },
  size_chart: { plural: 'Size charts', singular: 'size chart' },
  promotion: { plural: 'Promotions', singular: 'promotion' },
  promo_code: { plural: 'Promo codes', singular: 'promo code' },
  loyalty_rule: { plural: 'Loyalty rules', singular: 'loyalty rule' },
  campaign: { plural: 'Campaigns', singular: 'campaign' },
  customer: { plural: 'Customers', singular: 'customer' },
  delivery_area: { plural: 'Delivery areas', singular: 'delivery area' },
  home_slide: { plural: 'Home slides', singular: 'home slide' },
  page: { plural: 'Info pages', singular: 'info page' },
  settings: { plural: 'Settings', singular: 'settings' },
  staff: { plural: 'Staff', singular: 'staff member' },
  assistant_connection: { plural: 'Assistant connections', singular: 'assistant connection' },
};

export const entityLabel = (entity: string): string => ENTITIES[entity]?.singular ?? entity.replace(/_/g, ' ');

const SYSTEM_ACTORS: Record<string, string> = { system: 'System', customer: 'Customer' };

/** Who did it: a staff member, "Assistant for Rana", the system or a customer. */
export function actorLabel(e: { actor_type: string; actor_name: string | null; on_behalf_of_name?: string | null }): string {
  if (e.actor_type === 'assistant') return e.on_behalf_of_name ? `Assistant for ${e.on_behalf_of_name}` : 'Assistant';
  return e.actor_name ?? SYSTEM_ACTORS[e.actor_type] ?? 'Someone';
}

export const PERIODS = [
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: 'all', label: 'All time' },
] as const;

/** The start of the chosen window, counted back from now (so "24 hours" is the last 24 hours, not since midnight). */
export function periodStart(days: string, now: number = Date.now()): string | undefined {
  if (days === 'all') return undefined;
  const n = Number(days);
  const valid = PERIODS.some((p) => p.value === days) && Number.isFinite(n);
  return daysAgoIso(valid ? n : 7, now);
}
