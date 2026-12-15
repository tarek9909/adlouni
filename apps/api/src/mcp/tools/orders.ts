import { z } from 'zod';
import { ApiError } from '../bridge.ts';
import { compact, cursor, defineTool, id, isEmpty, isoDate, limit, settle } from './define.ts';

const ORDER_STATUS = z.enum(['new', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refused', 'returned']);
const LINE = z.object({ productId: id, colourId: id, sizeId: id, qty: z.number().int().min(1) });

/** Order detail without the fields that are internal to the store. */
function tidy(order: any) {
  if (!order || typeof order !== 'object') return order;
  const { tracking_token: _t, idempotency_key: _k, ...rest } = order;
  return rest;
}

export const orderTools = [
  defineTool({
    name: 'find_orders',
    title: 'Search orders',
    description:
      'Lists orders, newest first, with customer name, phone, status, total and item count, plus how many orders are in each status. q matches an order number (ADL-1042), a customer name or a phone number. All payments are cash on delivery.',
    input: {
      status: ORDER_STATUS.optional(),
      q: z.string().optional().describe('Order number, customer name or phone'),
      from: isoDate.optional().describe('Placed at or after this moment'),
      to: isoDate.optional().describe('Placed before this moment'),
      cursor,
      limit: limit(),
    },
    readOnly: true,
    run: async (a, { api }) => {
      const [list, counts] = await Promise.all([
        api.get('/orders', { status: a.status, q: a.q, from: a.from, to: a.to, cursor: a.cursor, limit: a.limit ?? 25 }),
        a.cursor ? undefined : settle(api.get('/orders/counts')),
      ]);
      return compact({ ...list, countsByStatus: counts });
    },
  }),

  defineTool({
    name: 'get_order',
    title: 'Get one order',
    description:
      'Everything about one order: lines, money, delivery address, status history, the customer, loyalty codes it earned, returns, and allowedMoves (the statuses it can move to next). Optionally also the ready-to-send WhatsApp message for the customer, or the delivery slip data.',
    input: {
      orderId: id,
      whatsapp: z.enum(['confirmOrder', 'shipped']).optional().describe('Also return the WhatsApp link and text for this template; nothing is sent'),
      slip: z.boolean().optional().describe('true: also return the delivery slip (address, items, cash to collect)'),
    },
    readOnly: true,
    run: async (a, { api }) => {
      const [order, whatsapp, slips] = await Promise.all([
        api.get(`/orders/${a.orderId}`),
        a.whatsapp ? api.get(`/orders/${a.orderId}/whatsapp`, { template: a.whatsapp }) : undefined,
        a.slip ? api.get('/orders/slips/print', { ids: String(a.orderId) }) : undefined,
      ]);
      if (!whatsapp && !slips) return tidy(order);
      return compact({ order: tidy(order), whatsapp, slip: slips?.slips?.[0] });
    },
  }),

  defineTool({
    name: 'change_order_status',
    title: 'Move orders to a new status',
    description:
      'Moves one or more orders along: new → confirmed or cancelled; confirmed → shipped or cancelled; shipped → delivered or refused. cancelled and refused need a reason. A delivered order cannot be moved to returned here: use create_return, which knows which items came back and which can be resold. Side effects are real: cancelling releases stock, shipping takes stock off hand, delivering issues loyalty codes (returned as issuedCodes), refusing counts against the customer (suggestBlock says when to offer blocking them). Each order is handled on its own; the result lists which succeeded.',
    input: {
      orderIds: z.array(id).min(1).max(50),
      to: ORDER_STATUS.exclude(['new', 'returned']),
      reason: z.string().optional().describe('Required for cancelled and refused'),
      courierName: z.string().optional().describe('Stored when moving to shipped'),
      courierNote: z.string().optional().describe('Stored when moving to shipped'),
    },
    destructive: true,
    run: async (a, { api }) => {
      const body = compact({ to: a.to, reason: a.reason, courierName: a.courierName, courierNote: a.courierNote });
      const results = [];
      for (const orderId of a.orderIds) {
        try {
          const r = await api.post(`/orders/${orderId}/status`, body);
          results.push({ orderId, ok: true, number: r.order.number, status: r.order.status, issuedCodes: r.issuedCodes, suggestBlock: r.suggestBlock, customerId: r.order.customer_id });
        } catch (e) {
          if (!(e instanceof ApiError)) throw e;
          if (a.orderIds.length === 1) throw e;
          results.push({ orderId, ok: false, error: e.code, message: e.message, details: e.details });
        }
      }
      return { results };
    },
  }),

  defineTool({
    name: 'edit_order',
    title: 'Edit an order that has not shipped',
    description:
      'Changes the address, delivery area, note or items of an order that is still new or confirmed. The address is in parts: send street, building, floor and referencePoint together (the region is the delivery area); address alone is free text and clears the parts. Sending items replaces every line, re-reserves stock and re-prices the whole order at today\'s prices and promotions, so tell the person the new total.',
    input: {
      orderId: id,
      street: z.string().optional(),
      building: z.string().optional(),
      floor: z.string().optional(),
      referencePoint: z.string().optional().describe('A landmark near the building, for the courier'),
      address: z.string().optional().describe('Free-text address, only when the parts are not known'),
      areaId: id.optional().describe('Delivery area id; changes the delivery fee'),
      note: z.string().nullable().optional(),
      items: z.array(LINE).optional().describe('The complete new list of lines. A line whose colour or size was deleted cannot be re-priced: it stays as it is unless its id is in remove'),
      remove: z.array(id).optional().describe('Order line ids to take off the order'),
      dryRun: z.boolean().optional().describe('true: only report the new total and any promo code that would be removed; nothing is saved'),
    },
    destructive: true,
    run: async ({ orderId, ...fields }, { api }) => {
      const body = compact(fields);
      if (isEmpty(body)) throw new ApiError(400, 'nothing_to_change', 'Give at least one field to change.');
      return tidy(await api.patch(`/orders/${orderId}`, body));
    },
  }),

  defineTool({
    name: 'create_return',
    title: 'Record a return or exchange',
    description:
      'For a delivered order: records returned items (orderItemId comes from the order\'s items) and puts them back in stock unless restock is false. kind "exchange" also needs replacement lines and creates a linked order for them at no charge. When every unit has been returned the order becomes "returned".',
    input: {
      orderId: id,
      kind: z.enum(['return', 'exchange']),
      reason: z.string().optional(),
      items: z.array(z.object({ orderItemId: id, qty: z.number().int().min(1), restock: z.boolean().optional().describe('false when the item is damaged and should not go back on sale') })).min(1),
      replacement: z.array(LINE).optional().describe('Required for an exchange: what the customer gets instead'),
    },
    destructive: true, // it changes stock and can move the order to "returned"
    run: async ({ orderId, ...body }, { api }) => {
      const r = await api.post(`/orders/${orderId}/returns`, compact(body));
      return { ...r, order: tidy(r.order) };
    },
  }),

  defineTool({
    name: 'find_customers',
    title: 'Search customers or get one',
    description:
      'Without customerId: lists customers (no accounts; a customer is a phone number) with order counts and total spent. With customerId: one customer with addresses, orders and promo codes. filter: returning = 2 or more delivered orders, inactive = no order in 60 days.',
    input: {
      customerId: id.optional().describe('Return this one customer in full'),
      q: z.string().optional().describe('Part of the name or phone number'),
      filter: z.enum(['returning', 'blocked', 'inactive']).optional(),
      cursor,
      limit: limit(),
    },
    readOnly: true,
    run: (a, { api }) =>
      a.customerId ? api.get(`/customers/${a.customerId}`) : api.get('/customers', { q: a.q, filter: a.filter, cursor: a.cursor, limit: a.limit ?? 25 }),
  }),

  defineTool({
    name: 'send_customer_email',
    title: 'Email a customer',
    description:
      'Sends an email to a customer now, from the connected store Gmail. Either an order message (orderId + template: confirmOrder or shipped, the same words as the WhatsApp templates, with a link to the order) or your own message (customerId + subject + text). Fails with no_email when the customer has no email address and email_off when the store has no email connected. Say what you will send and to whom, and wait for a yes, before calling it.',
    input: {
      orderId: id.optional().describe('Send an order message for this order'),
      template: z.enum(['confirmOrder', 'shipped']).optional().describe('With orderId; default confirmOrder'),
      customerId: id.optional().describe('Send your own message to this customer'),
      subject: z.string().optional().describe('With customerId'),
      text: z.string().optional().describe('With customerId: the message, plain text'),
    },
    run: (a, { api }) =>
      a.orderId ? api.post(`/orders/${a.orderId}/email`, { template: a.template ?? 'confirmOrder' }) : api.post(`/customers/${a.customerId}/email`, { subject: a.subject ?? '', text: a.text ?? '' }),
  }),

  defineTool({
    name: 'set_customer_block',
    title: 'Block or unblock a customer',
    description: 'A blocked customer cannot place orders and is left out of campaigns. Blocking needs a reason. Unblocking also resets their refused-order count to 0.',
    input: {
      customerId: id,
      blocked: z.boolean(),
      reason: z.string().optional().describe('Required when blocking'),
    },
    destructive: true,
    run: (a, { api }) => (a.blocked ? api.post(`/customers/${a.customerId}/block`, { reason: a.reason }) : api.post(`/customers/${a.customerId}/unblock`)),
  }),
];
