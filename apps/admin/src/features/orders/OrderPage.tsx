import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Pencil, Phone, Printer, RotateCcw, Send, ShieldAlert, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, errorMessage } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { dateTime, money, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { Badge, Card, DL, ErrorState, InlineAlert, ORDER_STATUS, PageHeader, PageSkeleton, StatusBadge } from '../../ui/layout.tsx';
import { ConfirmDialog, Dialog, Menu } from '../../ui/overlay.tsx';
import { blockCustomer, changeOrderStatus, markCodeSent } from './actions.ts';
import { EditOrderDialog } from './EditOrderDialog.tsx';
import { ReturnDialog } from './ReturnDialog.tsx';
import { rewardText, type OrderDetail, type Status } from './types.ts';

const MOVE_LABEL: Partial<Record<Status, string>> = {
  confirmed: 'Confirm',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
  refused: 'Mark refused',
};
const ACTOR: Record<string, string> = { customer: 'Customer', system: 'System', assistant: 'Assistant', staff: 'Staff' };

export default function OrderPage() {
  const id = Number(useParams().id);
  const me = useStaff();
  const canEdit = can(me, 'orders', 'edit');
  const q = useQuery({
    queryKey: qk.orders.detail(id),
    queryFn: ({ signal }) => api.getWithEtag<OrderDetail>(`/orders/${id}`, { signal }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    enabled: Number.isInteger(id) && id > 0,
  });
  const status = useAction(changeOrderStatus);
  const block = useAction(blockCustomer);
  const send = useAction(markCodeSent);
  const navigate = useNavigate();
  const [move, setMove] = useState<Status | null>(null);
  const [courier, setCourier] = useState({ name: '', note: '' });
  const [editing, setEditing] = useState(false);
  const [returning, setReturning] = useState(false);
  const [issued, setIssued] = useState<{ id: number; code: string; kind: string; value: number; expiresAt: string }[] | null>(null);
  const [suggestBlock, setSuggestBlock] = useState(false);

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error ?? new Error('Not found')} onRetry={() => q.refetch()} />;
  const o = q.data.data;
  const etag = q.data.etag;
  const editable = canEdit && (o.status === 'new' || o.status === 'confirmed');
  const moves = o.allowedMoves.filter((m) => m !== 'returned');
  const primary = moves.find((m) => m !== 'cancelled' && m !== 'refused');

  async function doMove(to: Status, reason = '') {
    const r = await status.run({ id: o.id, number: o.number, to, reason, courierName: courier.name, courierNote: courier.note, etag });
    if (r) {
      setMove(null);
      setCourier({ name: '', note: '' });
      if (r.issuedCodes.length) setIssued(r.issuedCodes);
      if (r.suggestBlock) setSuggestBlock(true);
    }
    return !!r;
  }

  const openWhatsApp = async (template: 'confirmOrder' | 'shipped') => {
    // open the tab synchronously so pop-up blockers allow it, then point it at the link
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api.get<{ url: string }>(`/orders/${o.id}/whatsapp`, { query: { template } });
      if (w) w.location.href = r.url;
      else window.location.href = r.url;
    } catch (e) {
      w?.close();
      toast.error(errorMessage(e));
    }
  };

  const sendCode = async (c: { id: number; code: string }) => {
    const w = window.open('about:blank', '_blank');
    const r = await send.run(c);
    if (r && w) w.location.href = r.url;
    else w?.close();
    if (r) toast.success(`WhatsApp opened for ${c.code}`);
  };

  const timeline = [...o.history].reverse();

  return (
    <div className="pb-16 md:pb-0">
      <PageHeader
        back={{ to: '/orders', label: 'Orders' }}
        title={
          <span className="flex items-center gap-3">
            {o.number} <StatusBadge status={o.status} />
          </span>
        }
        description={`Placed ${dateTime(o.placed_at)} · ${relative(o.placed_at)}`}
        actions={
          <>
            <Button variant="outline" size="sm" icon={<Printer className="size-4" />} onClick={() => navigate(`/orders/print?ids=${o.id}`)}>
              Packing slip
            </Button>
            {editable && (
              <Button variant="outline" size="sm" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {canEdit && o.status === 'delivered' && (
              <Button variant="outline" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => setReturning(true)}>
                Return or exchange
              </Button>
            )}
            {canEdit && primary && (
              <span className="hidden md:contents">
                <Button size="sm" loading={status.pending && move === null} onClick={() => (primary === 'confirmed' ? doMove('confirmed') : setMove(primary))}>
                  {MOVE_LABEL[primary]}
                </Button>
              </span>
            )}
            {canEdit && (
              <Menu
                label="More order actions"
                items={moves
                  .filter((m) => m !== primary)
                  .map((m) => ({ label: MOVE_LABEL[m] ?? m, danger: m === 'cancelled' || m === 'refused', onSelect: () => setMove(m) }))}
              />
            )}
          </>
        }
      />

      {o.customer?.is_blocked && (
        <div className="mb-4">
          <InlineAlert tone="danger">This customer is blocked and cannot place new orders.</InlineAlert>
        </div>
      )}
      {o.exchange_of_order_id && (
        <div className="mb-4">
          <InlineAlert tone="info">
            Replacement for an exchange.{' '}
            <Link className="underline" to={`/orders/${o.exchange_of_order_id}`}>
              Open the original order
            </Link>
          </InlineAlert>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title={`Items (${o.items.reduce((a, i) => a + i.qty, 0)})`} padded={false}>
            <ul className="divide-y divide-line">
              {o.items.map((it) => (
                <li key={it.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    {can(me, 'products') ? (
                      <Link to={`/products/${it.product_id}`} className="font-medium hover:underline">
                        {it.title_snapshot}
                      </Link>
                    ) : (
                      <span className="font-medium">{it.title_snapshot}</span>
                    )}
                    <p className="text-[13px] text-ink-2">
                      {it.colour_snapshot} · {it.size_snapshot} · Qty {it.qty}
                    </p>
                  </div>
                  <div className="text-right text-sm tabular">
                    <div>{money(it.line_total_cents)}</div>
                    <div className="text-[12px] text-ink-3">
                      {it.qty} × {money(it.unit_price_cents)}
                      {it.original_price_cents > it.unit_price_cents && <span className="ml-1 line-through">{money(it.original_price_cents)}</span>}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t border-line px-4 py-3 text-sm sm:px-5">
              <dl className="ml-auto flex max-w-xs flex-col gap-1.5 tabular">
                <Row label="Subtotal" value={money(o.subtotal_cents)} />
                {o.promo_savings_cents > 0 && <Row label="Promotion savings" value={`included (${money(o.promo_savings_cents)})`} muted />}
                {o.order_offer_cents > 0 && <Row label="Order offer" value={`−${money(o.order_offer_cents)}`} />}
                {o.code_discount_cents > 0 && <Row label={`Code ${o.code ?? ''}`} value={`−${money(o.code_discount_cents)}`} />}
                {o.code && o.code_discount_cents === 0 && <Row label={`Code ${o.code}`} value="free delivery" muted />}
                <Row label={`Delivery (${o.area_name})`} value={o.delivery_fee_cents ? money(o.delivery_fee_cents) : 'Free'} />
                <div className="mt-1 flex justify-between border-t border-line pt-2 text-base font-semibold">
                  <dt>Cash to collect</dt>
                  <dd>{money(o.total_cents)}</dd>
                </div>
              </dl>
            </div>
          </Card>

          {(o.rewardCodes.length > 0 || issued) && (
            <Card title="Loyalty codes earned">
              <ul className="flex flex-col gap-2">
                {(issued ? issued.map((c) => ({ id: c.id, code: c.code, kind: c.kind, value: c.value, expires_at: c.expiresAt, sent_at: null as string | null, status: 'active', used_count: 0 })) : o.rewardCodes).map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-3">
                    <code className="rounded-xs bg-muted px-2 py-1 text-[13px] font-semibold">{c.code}</code>
                    <span className="text-[13px] text-ink-2">
                      {rewardText(c.kind, c.value)} · expires {dateTime(c.expires_at)}
                    </span>
                    {c.used_count > 0 ? <Badge tone="ok">Used</Badge> : c.status !== 'active' ? <Badge>{c.status}</Badge> : c.sent_at ? <Badge tone="info">Sent {relative(c.sent_at)}</Badge> : null}
                    {can(me, 'codes_loyalty', 'edit') && c.status === 'active' && c.used_count === 0 && (
                      <Button size="sm" variant="outline" className="ml-auto" icon={<Send className="size-4" />} onClick={() => sendCode(c)}>
                        {c.sent_at ? 'Send again' : 'Send on WhatsApp'}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {o.returns.length > 0 && (
            <Card title="Returns and exchanges">
              <ul className="flex flex-col gap-2 text-sm">
                {o.returns.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    <Badge tone="danger-outline">{r.kind === 'exchange' ? 'Exchange' : 'Return'}</Badge>
                    <span>{dateTime(r.created_at)}</span>
                    {r.reason && <span className="text-ink-2">· {r.reason}</span>}
                    {r.replacement_order_id && (
                      <Link className="underline" to={`/orders/${r.replacement_order_id}`}>
                        Replacement order
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Timeline">
            <ol className="relative flex flex-col gap-4 border-l border-line pl-5">
              {timeline.map((h, i) => (
                <li key={i} className="relative">
                  <span className={`absolute top-1 -left-[25px] size-2.5 rounded-full ${i === 0 ? 'bg-primary' : 'bg-line-strong'}`} aria-hidden />
                  <p className="text-sm">
                    <span className="font-medium">{h.from_status ? `${ORDER_STATUS[h.from_status]?.label} → ${ORDER_STATUS[h.to_status]?.label}` : 'Order placed'}</span>
                    <span className="text-ink-2"> · {h.actor_name ?? ACTOR[h.actor_type] ?? h.actor_type}</span>
                  </p>
                  <p className="text-[12px] text-ink-3">{dateTime(h.created_at)}</p>
                  {h.reason && <p className="mt-1 text-[13px] text-ink-2">“{h.reason}”</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Customer">
            <p className="font-medium">
              {can(me, 'customers') ? (
                <Link to={`/customers/${o.customer_id}`} className="hover:underline">
                  {o.name}
                </Link>
              ) : (
                o.name
              )}
            </p>
            <p className="text-sm text-ink-2 tabular">{o.phone}</p>
            {o.customer && (
              <p className="mt-2 text-[12px] text-ink-3">
                {o.customer.order_count} orders · {o.customer.delivered_count} delivered
                {o.customer.refused_count > 0 && <span className="text-danger"> · {o.customer.refused_count} refused</span>}
              </p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a href={`tel:${o.phone}`} className="inline-flex h-9 items-center justify-center gap-2 rounded-sm border border-line-strong text-[13px] font-medium hover:bg-muted">
                <Phone className="size-4" /> Call
              </a>
              <Button size="sm" variant="outline" icon={<MessageCircle className="size-4" />} onClick={() => openWhatsApp(o.status === 'shipped' ? 'shipped' : 'confirmOrder')}>
                WhatsApp
              </Button>
            </div>
          </Card>
          <Card title="Delivery">
            <DL
              items={[
                ['Area', o.area_name],
                ['Address', <span className="whitespace-pre-line">{o.address}</span>],
                o.note ? ['Note', <span className="whitespace-pre-line">{o.note}</span>] : null,
                o.courier_name ? ['Courier', o.courier_name] : null,
                o.courier_note ? ['Courier note', o.courier_note] : null,
                o.shipped_at ? ['Shipped', dateTime(o.shipped_at)] : null,
                o.delivered_at ? ['Delivered', dateTime(o.delivered_at)] : null,
              ]}
            />
          </Card>
        </div>
      </div>

      {/* phone: main action always in reach */}
      {canEdit && primary && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
          <Button className="w-full" loading={status.pending && move === null} onClick={() => (primary === 'confirmed' ? doMove('confirmed') : setMove(primary))}>
            {MOVE_LABEL[primary]} · {money(o.total_cents)}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={move === 'cancelled' || move === 'refused'}
        onOpenChange={(v) => !v && setMove(null)}
        title={move === 'cancelled' ? `Cancel ${o.number}?` : `Mark ${o.number} as refused?`}
        description={move === 'cancelled' ? 'Reserved stock goes back on sale and the promo code is given back.' : 'The customer refused the parcel. Stock goes back on hand and the refusal is counted on the customer.'}
        confirmLabel={move === 'cancelled' ? 'Cancel order' : 'Mark refused'}
        danger
        reason={{ label: 'Reason', required: true, placeholder: move === 'cancelled' ? 'e.g. customer asked to cancel' : 'e.g. not at home, refused to pay' }}
        onConfirm={(reason) => doMove(move!, reason)}
      />
      <Dialog
        open={move === 'shipped'}
        onOpenChange={(v) => !v && setMove(null)}
        title={`Ship ${o.number}`}
        description="Stock is taken off hand now. Courier details are optional."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMove(null)}>
              Cancel
            </Button>
            <Button icon={<Truck className="size-4" />} loading={status.pending} onClick={() => doMove('shipped')}>
              Mark shipped
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField label="Courier name" optional value={courier.name} maxLength={120} onChange={(e) => setCourier((c) => ({ ...c, name: e.target.value }))} />
          <TextField label="Courier note" optional value={courier.note} maxLength={255} onChange={(e) => setCourier((c) => ({ ...c, note: e.target.value }))} placeholder="Tracking number, driver phone…" />
        </div>
      </Dialog>
      <ConfirmDialog
        open={move === 'delivered' || move === 'confirmed'}
        onOpenChange={(v) => !v && setMove(null)}
        title={move === 'delivered' ? `Mark ${o.number} as delivered?` : `Confirm ${o.number}?`}
        description={move === 'delivered' ? `You collected ${money(o.total_cents)} in cash. Loyalty codes are issued now.` : 'The customer confirmed the order.'}
        confirmLabel={move === 'delivered' ? 'Mark delivered' : 'Confirm'}
        onConfirm={() => doMove(move!)}
      />

      <Dialog open={!!issued && issued.length > 0 && !editing} onOpenChange={(v) => !v && setIssued(null)} title="Loyalty codes issued" size="sm" footer={<Button onClick={() => setIssued(null)}>Done</Button>}>
        <p className="mb-3 text-[13px] text-ink-2">Send them to {o.name.split(' ')[0]} now, or later from this page.</p>
        <ul className="flex flex-col gap-2">
          {issued?.map((c) => (
            <li key={c.id} className="flex items-center gap-3">
              <code className="rounded-xs bg-muted px-2 py-1 text-[13px] font-semibold">{c.code}</code>
              <span className="text-[13px] text-ink-2">{rewardText(c.kind, c.value)}</span>
              {can(me, 'codes_loyalty', 'edit') && (
                <Button size="sm" variant="outline" className="ml-auto" icon={<Send className="size-4" />} onClick={() => sendCode(c)}>
                  WhatsApp
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Dialog>

      <ConfirmDialog
        open={suggestBlock && can(me, 'customers', 'edit')}
        onOpenChange={setSuggestBlock}
        title={`Block ${o.name}?`}
        description={`This customer has refused ${o.customer ? o.customer.refused_count : 'several'} orders, which reaches the refusal limit. Blocked customers cannot order online.`}
        confirmLabel="Block customer"
        danger
        reason={{ label: 'Reason', required: true, placeholder: 'Refused several deliveries' }}
        onConfirm={(reason) => block.run({ id: o.customer_id, reason }).then(Boolean)}
      >
        <p className="mb-2 flex items-center gap-2 text-[13px] text-ink-2">
          <ShieldAlert className="size-4" /> You can unblock them later from Customers.
        </p>
      </ConfirmDialog>

      {editing && <EditOrderDialog order={o} etag={etag} onClose={() => setEditing(false)} />}
      {returning && <ReturnDialog order={o} onClose={() => setReturning(false)} />}
    </div>
  );
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${muted ? 'text-ink-3' : ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
