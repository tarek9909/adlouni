import { defineAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { money } from '../../lib/format.ts';

export type PromoKind = 'percent' | 'fixed' | 'order_amount';
export type PromoTarget = 'store' | 'products' | 'categories';
export type PromoStatus = 'scheduled' | 'running' | 'paused' | 'ended';

export interface PromotionRow {
  id: number;
  name: string;
  kind: PromoKind;
  value: number;
  min_order_cents: number | null;
  target: PromoTarget;
  starts_at: string;
  ends_at: string | null;
  is_paused: boolean;
  status: PromoStatus;
  orders: number;
  sales_cents: number;
  updated_at: string;
}
export interface PromotionDetail extends Omit<PromotionRow, 'orders' | 'sales_cents'> {
  products: { id: number; title: string }[];
  categories: { id: number; name: string }[];
}
export interface PromotionBody {
  name: string;
  kind: PromoKind;
  value: number;
  minOrderCents: number | null;
  target: PromoTarget;
  productIds: number[];
  categoryIds: number[];
  startsAt: string;
  endsAt: string | null;
}

export const STATUS_TONE: Record<PromoStatus, 'ok' | 'info' | 'neutral' | 'outline'> = { running: 'ok', scheduled: 'info', paused: 'neutral', ended: 'outline' };
export const STATUS_TEXT: Record<PromoStatus, string> = { running: 'Running', scheduled: 'Scheduled', paused: 'Paused', ended: 'Ended' };

export function discountText(kind: PromoKind, value: number, min?: number | null) {
  if (kind === 'percent') return `${value}% off`;
  if (kind === 'fixed') return `${money(value)} off each item`;
  return `${money(value)} off orders over ${money(min ?? 0)}`;
}

const keys = () => [qk.promotions.all, ['products', 'list'], qk.reports.all];

export const createPromotion = defineAction({
  id: 'promotions.create',
  area: 'promotions',
  level: 'edit',
  describe: (p: PromotionBody) => `${discountText(p.kind, p.value, p.minOrderCents)}: ${p.name}`,
  run: (p: PromotionBody) => api.post<PromotionDetail>('/promotions', p),
  invalidates: () => keys(),
  success: (o) => `“${o.name}” created (${STATUS_TEXT[o.status].toLowerCase()})`,
});

export const updatePromotion = defineAction({
  id: 'promotions.update',
  area: 'promotions',
  level: 'edit',
  describe: (i: { id: number; patch: Partial<PromotionBody> }) => `Update promotion #${i.id}`,
  run: (i: { id: number; patch: Partial<PromotionBody>; etag: string | null }) => api.patch<PromotionDetail>(`/promotions/${i.id}`, i.patch, { ifMatch: i.etag }),
  invalidates: (i) => [...keys(), qk.promotions.detail(i.id)],
  success: () => 'Promotion saved',
});

export const promotionCommand = defineAction({
  id: 'promotions.command',
  area: 'promotions',
  level: 'edit',
  describe: (i: { id: number; cmd: 'pause' | 'resume' | 'end'; name: string }) => `${i.cmd === 'end' ? 'End' : i.cmd === 'pause' ? 'Pause' : 'Resume'} “${i.name}”`,
  run: (i: { id: number; cmd: 'pause' | 'resume' | 'end'; name: string }) => api.post<PromotionDetail>(`/promotions/${i.id}/${i.cmd}`),
  invalidates: (i) => [...keys(), qk.promotions.detail(i.id)],
  success: (o) => `“${o.name}” is now ${STATUS_TEXT[o.status].toLowerCase()}`,
});
