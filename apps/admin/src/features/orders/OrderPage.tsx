import { useQuery } from '@tanstack/react-query';
import { Check, ImageOff, Mail, MessageCircle, Pencil, Phone, Printer, RotateCcw, Send, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, errorMessage } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { cx, dateTime, money, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Badge, Card, DL, ErrorState, InlineAlert, ORDER_STATUS, PageHeader, PageSkeleton, StatusBadge } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { changeOrderStatus, markCodeSent } from './actions.ts';
import { useBlockPrompt } from './BlockPrompt.tsx';
import { MOVE_LABEL, MoveDialog, type MoveResult } from './MoveDialog.tsx';
import { EditOrderDialog } from './EditOrderDialog.tsx';
import { ReturnDialog } from './ReturnDialog.tsx';
import { rewardText, type OrderDetail, type Status } from './types.ts';
import { codeEmailable, emailCode, EmailDialog, OrderEmailDialog } from '../messages/email.tsx';

const NEXT_HINT: Partial<Record<Status, string>> = {
  confirmed: 'Call or message the customer to check the order and address.',
  shipped: 'Pack the items and hand the parcel to the courier.',
  delivered: 'When the courier brings back the cash.',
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
  const send = useAction(markCodeSent);
  const mailCode = useAction(emailCode);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailingCode, setEmailingCode] = useState<{ id: number; code: string; kind: string; value: number } | null>(null);
  const navigate = useNavigate();
  const [move, setMove] = useState<Status | null>(null);
  const [editing, setEditing] = useState(false);
  const [returning, setReturning] = useState(false);
  const [issued, setIssued] = useState<{ id: number; code: string; kind: string; value: number; expiresAt: string }[] | null>(null);
  const blockPrompt = useBlockPrompt();

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error ?? new Error('Not found')} onRetry={() => q.refetch()} />;
  const o = q.data.data;
  const etag = q.data.etag;
  const editable = canEdit && (o.status === 'new' || o.status === 'confirmed');
  const moves = o.allowedMoves.filter((m) => m !== 'returned');
  const primary = moves.find((m) => m !== 'cancelled' && m !== 'refused');

  const afterMove = (r: MoveResult) => {
    if (r.issuedCodes.length) setIssued(r.issuedCodes);
    blockPrompt.onMoved(r);
  };
  // confirming is a single click; every other move opens its popup
  async function runPrimary() {
    if (primary !== 'confirmed') return setMove(primary ?? null);
    const r = await status.run({ id: o.id, number: o.number, to: 'confirmed', etag });
    if (r) afterMove(r);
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
            {o.number}
            <span className="font-sans">
              <StatusBadge status={o.status} />
            </span>
          </span>
        }
        description={`Placed ${dateTime(o.placed_at)} · ${relative(o.placed_at)}`}
        actions={
          <>
            <Button variant="outline" size="sm" icon={<Printer className="size-4" />} onClick={() => navigate(`/orders/print?ids=${o.id}&from=${o.id}`)}>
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

      <div className="flex flex-col gap-4">
        {/* where the order is, and the one thing to do next */}
        <Card>
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <Progress order={o} />
            {canEdit && moves.length > 0 && (
              <div className="flex shrink-0 flex-col gap-2 lg:w-72">
                {primary && (
                  <>
                    <p className="text-[12px] font-semibold tracking-wider text-ink-3 uppercase">Next step</p>
                    <Button loading={status.pending && move === null} onClick={runPrimary}>
                      {MOVE_LABEL[primary]}
                    </Button>
                    {NEXT_HINT[primary] && <p className="text-[12px] text-ink-3">{NEXT_HINT[primary]}</p>}
                  </>
                )}
                {moves
                  .filter((m) => m !== primary)
                  .map((m) => (
                    <Button key={m} variant="outline" size="sm" className="text-danger!" onClick={() => setMove(m)}>
                      {MOVE_LABEL[m] ?? m}
                    </Button>
                  ))}
              </div>
            )}
          </div>
        </Card>

        <div className="grid gap-4 md:grid-cols-2">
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
            {o.customer?.email && <p className="text-sm break-all text-ink-2">{o.customer.email}</p>}
            {o.customer && (
              <p className="mt-2 text-[12px] text-ink-3">
                {o.customer.order_count} orders · {o.customer.delivered_count} delivered
                {o.customer.refused_count > 0 && <span className="text-danger"> · {o.customer.refused_count} refused</span>}
              </p>
            )}
            <div className={cx('mt-3 grid gap-2', o.customer?.email && canEdit ? 'grid-cols-3' : 'grid-cols-2')}>
              <a href={`tel:${o.phone}`} className="inline-flex h-9 items-center justify-center gap-2 rounded-sm border border-line-strong text-[13px] font-medium hover:bg-muted">
                <Phone className="size-4" /> Call
              </a>
              <Button size="sm" variant="outline" icon={<MessageCircle className="size-4" />} onClick={() => openWhatsApp(o.status === 'shipped' ? 'shipped' : 'confirmOrder')}>
                WhatsApp
              </Button>
              {o.customer?.email && canEdit && (
                <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => setEmailOpen(true)}>
                  Email
                </Button>
              )}
            </div>
          </Card>
          <Card title="Delivery">
            <DL
              items={[
                ['Region', o.area_name],
                ...(o.street !== null
                  ? ([
                      ['Street', o.street],
                      ['Building', o.building],
                      ['Floor', o.floor],
                      ['Reference point', o.reference_point],
                    ] as [string, string | null][])
                  : ([['Address', <span className="whitespace-pre-line">{o.address}</span>]] as [string, React.ReactNode][])),
                o.note ? ['Note', <span className="whitespace-pre-line">{o.note}</span>] : null,
                o.courier_name ? ['Courier', o.courier_name] : null,
                o.courier_note ? ['Courier note', o.courier_note] : null,
              ]}
            />
          </Card>
        </div>

        <Card title={`Items (${o.items.reduce((a, i) => a + i.qty, 0)})`} padded={false}>
          <ul className="divide-y divide-line">
            {o.items.map((it) => (
              <li key={it.id} className="flex items-center gap-4 px-4 py-3 sm:px-5">
                {it.photo ? (
                  <img src={it.photo} alt="" loading="lazy" className="size-16 shrink-0 rounded-sm border border-line object-cover sm:size-20" />
                ) : (
                  <span className="flex size-16 shrink-0 items-center justify-center rounded-sm border border-line text-ink-3 sm:size-20">
                    <ImageOff className="size-5" aria-label="No photo" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  {can(me, 'products') ? (
                    <Link to={`/products/${it.product_id}`} className="font-medium hover:underline">
                      {it.title_snapshot}
                    </Link>
                  ) : (
                    <span className="font-medium">{it.title_snapshot}</span>
                  )}
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    {it.colour_snapshot && <Badge>{it.colour_snapshot}</Badge>}
                    <Badge>Size {it.size_snapshot}</Badge>
                    <Badge tone={it.qty > 1 ? 'dark' : 'neutral'}>Qty {it.qty}</Badge>
                  </p>
                </div>
                <div className="text-right text-sm tabular">
                  <div className="font-medium">{money(it.line_total_cents)}</div>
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

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title="History">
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
          <div className="flex flex-col gap-4">
            {o.rewardCodes.length > 0 && (
              <Card title="Loyalty codes earned">
                <ul className="flex flex-col gap-2">
                  {o.rewardCodes.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-3">
                      <code className="rounded-xs bg-muted px-2 py-1 text-[13px] font-semibold">{c.code}</code>
                      <span className="text-[13px] text-ink-2">
                        {rewardText(c.kind, c.value)} · expires {dateTime(c.expires_at)}
                      </span>
                      {c.used_count > 0 ? <Badge tone="ok">Used</Badge> : c.status !== 'active' ? <Badge tone={c.status === 'expired' ? 'outline' : 'neutral'}>{c.status === 'expired' ? 'Expired' : c.status === 'disabled' ? 'Disabled' : c.status}</Badge> : c.sent_at ? <Badge tone="info">Sent {relative(c.sent_at)}</Badge> : null}
                      {can(me, 'codes_loyalty', 'edit') && c.status === 'active' && c.used_count === 0 && (
                        <Button size="sm" variant="outline" className="ml-auto" icon={<Send className="size-4" />} onClick={() => sendCode(c)}>
                          {c.sent_at ? 'Send again' : 'Send on WhatsApp'}
                        </Button>
                      )}
                      {can(me, 'codes_loyalty', 'edit') && c.used_count === 0 && codeEmailable({ phone: o.phone, status: c.status, email: o.customer?.email, optedOut: o.customer?.email_opt_out_at }) && (
                        <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => setEmailingCode(c)}>
                          Email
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
                    <li key={r.id} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="danger-outline">{r.kind === 'exchange' ? 'Exchange' : 'Return'}</Badge>
                        <span>{dateTime(r.created_at)}</span>
                        {r.reason && <span className="text-ink-2">· {r.reason}</span>}
                        {r.kind === 'return' && (r.refund_cents ?? 0) > 0 && <span className="ml-auto font-medium tabular">Refunded {money(r.refund_cents!)}</span>}
                        {r.replacement_order_id && (
                          <Link className="underline" to={`/orders/${r.replacement_order_id}`}>
                            Replacement order
                          </Link>
                        )}
                      </div>
                      {r.items && r.items.length > 0 && (
                        <ul className="ml-1 flex flex-col gap-1 border-l border-line pl-3 text-[13px]">
                          {r.items.map((it, n) => (
                            <li key={n} className="flex flex-wrap items-baseline gap-x-2">
                              <span>
                                {it.qty} × {it.title}
                              </span>
                              <span className="text-ink-3">{[it.colour, it.size ? `Size ${it.size}` : null].filter(Boolean).join(' · ')}</span>
                              <span className={it.backToStock ?? it.restocked ? 'text-ink-3' : 'text-danger'}>{it.backToStock ?? it.restocked ? 'back in stock' : 'not restocked'}</span>
                              {r.kind === 'return' && (it.refund_cents ?? 0) > 0 && <span className="ml-auto tabular">{money(it.refund_cents!)}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* phone: main action always in reach */}
      {canEdit && primary && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
          <Button className="w-full" loading={status.pending} onClick={runPrimary}>
            {MOVE_LABEL[primary]} · {money(o.total_cents)}
          </Button>
        </div>
      )}

      {o.customer?.email && <OrderEmailDialog order={o} open={emailOpen} onOpenChange={setEmailOpen} />}
      <EmailDialog
        open={!!emailingCode}
        onOpenChange={(v) => !v && setEmailingCode(null)}
        title={`Email code ${emailingCode?.code ?? ''}`}
        to={o.customer?.email ?? ''}
        note="The email has the code, what it gives and when it expires, and a link to stop offers by email."
        onSend={() => mailCode.run({ id: emailingCode!.id, code: emailingCode!.code })}
      >
        {emailingCode && (
          <p className="text-[13px]">
            <code className="rounded-xs bg-muted px-2 py-1 font-semibold">{emailingCode.code}</code> <span className="text-ink-2">{rewardText(emailingCode.kind, emailingCode.value)}</span>
          </p>
        )}
      </EmailDialog>
      <MoveDialog order={o} to={move} etag={etag} onClose={() => setMove(null)} onDone={afterMove} />

      <Dialog open={!!issued && issued.length > 0 && !editing} onOpenChange={(v) => !v && setIssued(null)} title="Loyalty codes issued" size="sm" footer={<Button onClick={() => setIssued(null)}>Done</Button>}>
        <p className="mb-3 text-[13px] text-ink-2">Send them to {o.name.split(' ')[0]} now, or later from this page.</p>
        <ul className="flex flex-col gap-2">
          {issued?.map((c) => (
            <li key={c.id} className="flex items-center gap-3">
              <code className="rounded-xs bg-muted px-2 py-1 text-[13px] font-semibold">{c.code}</code>
              <span className="text-[13px] text-ink-2">{rewardText(c.kind, c.value)}</span>
              {can(me, 'codes_loyalty', 'edit') && (
                <Button size="sm" variant="outline" className="ml-auto" icon={<Send className="size-4" />} onClick={() => sendCode(c)}>
                  {o.rewardCodes.find((x) => x.id === c.id)?.sent_at ? 'Send again' : 'WhatsApp'}
                </Button>
              )}
              {can(me, 'codes_loyalty', 'edit') && codeEmailable({ phone: o.phone, status: 'active', email: o.customer?.email, optedOut: o.customer?.email_opt_out_at }) && (
                <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => setEmailingCode(c)}>
                  Email
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Dialog>

      {blockPrompt.dialog}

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

const STEPS: { status: Status; label: string; at: (o: OrderDetail) => string | null }[] = [
  { status: 'new', label: 'Placed', at: (o) => o.placed_at },
  { status: 'confirmed', label: 'Confirmed', at: (o) => o.confirmed_at },
  { status: 'shipped', label: 'Shipped', at: (o) => o.shipped_at },
  { status: 'delivered', label: 'Delivered', at: (o) => o.delivered_at },
];
const CLOSED: Partial<Record<Status, string>> = { cancelled: 'Cancelled', refused: 'Refused', returned: 'Returned' };

/** The order's path: placed → confirmed → shipped → delivered, ending in red when it was closed. */
function Progress({ order: o }: { order: OrderDetail }) {
  const closed = CLOSED[o.status];
  // a closed order shows the steps it actually reached, then where it ended
  const reached = STEPS.filter((s) => s.at(o)).length;
  const steps = closed ? [...STEPS.slice(0, Math.max(1, reached)), { status: o.status, label: closed, at: (x: OrderDetail) => x.closed_at }] : STEPS;
  const current = closed ? steps.length - 1 : STEPS.findIndex((s) => s.status === o.status);
  return (
    <ol className="flex min-w-0 flex-1 items-start" aria-label="Order progress">
      {steps.map((s, i) => {
        const end = !!closed && i === steps.length - 1;
        const done = i <= current;
        const at = s.at(o);
        return (
          <li key={s.status} className="flex min-w-0 flex-1 flex-col items-center text-center" aria-current={i === current ? 'step' : undefined}>
            <div className="flex w-full items-center">
              <span className={cx('h-0.5 flex-1', i === 0 ? 'invisible' : done ? (end ? 'bg-danger' : 'bg-primary') : 'bg-line')} />
              <span
                className={cx(
                  'flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-[12px] font-semibold',
                  end ? 'border-danger bg-danger text-white' : done ? 'border-primary bg-primary text-white' : 'border-line-strong bg-card text-ink-3',
                )}
              >
                {end ? <X className="size-4" aria-hidden /> : done ? <Check className="size-4" aria-hidden /> : i + 1}
              </span>
              <span className={cx('h-0.5 flex-1', i === steps.length - 1 ? 'invisible' : i < current ? (closed && i + 1 === steps.length - 1 ? 'bg-danger' : 'bg-primary') : 'bg-line')} />
            </div>
            <p className={cx('mt-1.5 text-[13px] font-medium', end ? 'text-danger' : !done && 'text-ink-3')}>{s.label}</p>
            <p className="min-h-4 text-[11px] text-ink-3">{at ? dateTime(at) : ''}</p>
          </li>
        );
      })}
    </ol>
  );
}
