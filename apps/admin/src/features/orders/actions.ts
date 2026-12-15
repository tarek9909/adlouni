import { defineAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { ORDER_STATUS } from '../../ui/layout.tsx';
import type { OrderDetail, Status } from './types.ts';

/** Everything an order change can touch: the lists, the reports, the customers (and their detail pages), and the codes (a code is given back, issued or voided). */
export const orderKeys = (id?: number) => [qk.orders.all, qk.reports.all, qk.customers.all, qk.codes.all, ...(id ? [qk.orders.detail(id)] : [])];

export const changeOrderStatus = defineAction({
  id: 'orders.changeStatus',
  area: 'orders',
  level: 'edit',
  describe: (i: { id: number; number: string; to: Status }) => `Move ${i.number} to ${ORDER_STATUS[i.to]?.label ?? i.to}`,
  run: (i: { id: number; number: string; to: Status; reason?: string; courierName?: string; courierNote?: string; etag?: string | null }) =>
    api.post<{ order: OrderDetail; issuedCodes: { id: number; code: string; kind: string; value: number; expiresAt: string }[]; suggestBlock: boolean }>(
      `/orders/${i.id}/status`,
      { to: i.to, reason: i.reason || undefined, courierName: i.courierName || undefined, courierNote: i.courierNote || undefined },
      { ifMatch: i.etag },
    ),
  // stock changes on ship/cancel/refuse/return, so product lists refresh too
  invalidates: (i) => [...orderKeys(i.id), qk.products.all, qk.codes.all],
  success: (o, i) => `${i.number} is now ${ORDER_STATUS[o.order.status]?.label ?? o.order.status}`,
});

export const bulkOrderStatus = defineAction({
  id: 'orders.bulkStatus',
  area: 'orders',
  level: 'edit',
  describe: (i: { ids: number[]; to: 'confirmed' | 'cancelled' }) => `Mark ${i.ids.length} orders ${i.to}`,
  run: (i: { ids: number[]; to: 'confirmed' | 'cancelled'; reason?: string }) => api.post<{ results: ({ id: number; ok: true } | { id: number; ok: false; error: string })[] }>('/orders/bulk-status', i),
  invalidates: () => [...orderKeys(), qk.products.all],
  success: (o) => {
    const ok = o.results.filter((r) => r.ok).length;
    const failed = o.results.length - ok;
    return failed ? `${ok} updated, ${failed} could not change (already moved or not allowed)` : `${ok} orders updated`;
  },
});

export interface EditOrderInput {
  id: number;
  etag?: string | null;
  address?: string;
  street?: string;
  building?: string;
  floor?: string;
  referencePoint?: string;
  areaId?: number;
  note?: string | null;
  /** lines to keep, by order line id; a new line has no orderItemId */
  items?: { orderItemId?: number; productId: number; colourId: number | null; sizeId: number; qty: number }[];
  /** lines that can't be re-priced, taken off on purpose */
  remove?: number[];
}

export interface CodeRemoved {
  code: string;
  reason: string;
  reasonCode: string;
}
/** The answer to an edit with dryRun: what would happen, nothing saved. */
export interface EditPreview {
  dryRun: true;
  previousTotalCents: number;
  subtotalCents: number;
  deliveryFeeCents: number;
  codeDiscountCents: number;
  totalCents: number;
  codeRemoved: CodeRemoved | null;
  keptLineIds: number[];
}

export const editSuccessText = (o: { codeRemoved?: CodeRemoved | null }) => (o.codeRemoved ? `Order updated. Code ${o.codeRemoved.code} was removed: ${o.codeRemoved.reason}` : 'Order updated');
export const editOrder = defineAction({
  id: 'orders.edit',
  area: 'orders',
  level: 'edit',
  describe: (i: EditOrderInput) => `Edit order #${i.id}`,
  run: ({ id, etag, ...body }: EditOrderInput) => api.patch<OrderDetail & { codeRemoved?: CodeRemoved | null; keptLineIds?: number[] }>(`/orders/${id}`, body, { ifMatch: etag }),
  invalidates: (i) => [...orderKeys(i.id), qk.products.all],
  success: (o) => editSuccessText(o),
});

export interface ReturnInput {
  id: number;
  kind: 'return' | 'exchange';
  reason?: string;
  items: { orderItemId: number; qty: number; restock: boolean }[];
  replacement?: { productId: number; colourId: number | null; sizeId: number; qty: number }[];
}
export const recordReturn = defineAction({
  id: 'orders.return',
  area: 'orders',
  level: 'edit',
  describe: (i: ReturnInput) => `Record a ${i.kind} on order #${i.id}`,
  run: ({ id, ...body }: ReturnInput) => api.post<{ returnId: number; replacementOrderId: number | null; orderStatus: Status; order: OrderDetail }>(`/orders/${id}/returns`, body),
  invalidates: (i) => [...orderKeys(i.id), qk.products.all, qk.codes.all],
  success: (o) => (o.replacementOrderId ? 'Exchange recorded and replacement order created' : o.orderStatus === 'returned' ? 'Return recorded; the order is now Returned' : 'Return recorded'),
});

export const blockCustomer = defineAction({
  id: 'customers.block',
  area: 'customers',
  level: 'edit',
  describe: (i: { id: number; reason: string }) => `Block customer #${i.id}`,
  run: (i: { id: number; reason: string }) => api.post(`/customers/${i.id}/block`, { reason: i.reason }),
  invalidates: (i) => [qk.customers.all, qk.customers.detail(i.id), qk.orders.all],
  success: () => 'Customer blocked',
});

export const unblockCustomer = defineAction({
  id: 'customers.unblock',
  area: 'customers',
  level: 'edit',
  describe: (i: { id: number }) => `Unblock customer #${i.id}`,
  run: (i: { id: number }) => api.post(`/customers/${i.id}/unblock`),
  invalidates: (i) => [qk.customers.all, qk.customers.detail(i.id), qk.orders.all],
  success: () => 'Customer unblocked',
});

export const markCodeSent = defineAction({
  id: 'codes.send',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id: number; code: string }) => `Send code ${i.code} on WhatsApp`,
  run: (i: { id: number; code: string }) => api.post<{ url: string; message: string }>(`/codes/${i.id}/send`),
  invalidates: () => [qk.codes.all, qk.orders.all, qk.customers.all, qk.loyalty.campaigns],
  success: false,
});
