import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle, Phone, ShieldCheck, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { dateOnly, dateTime, money, relative, whatsappUrl } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Badge, Card, DL, EmptyState, ErrorState, InlineAlert, PageHeader, PageSkeleton, StatusBadge } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';
import { blockCustomer, unblockCustomer } from '../orders/actions.ts';
import { rewardText } from '../orders/types.ts';
import { CustomerEmailDialog } from '../messages/email.tsx';
import { canExtend, ExtendCodeDialog } from '../codes/ExtendCode.tsx';

interface Customer {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  email_opt_out_at: string | null;
  order_count: number;
  delivered_count: number;
  refused_count: number;
  total_spent_cents: number;
  first_order_at: string | null;
  last_order_at: string | null;
  is_blocked: boolean;
  block_reason: string | null;
  blocked_at: string | null;
  addresses: { id: number; address: string; note: string | null; area: string; last_used_at: string }[];
  orders: { id: number; number: string; status: string; total_cents: number; placed_at: string }[];
  codes: { id: number; code: string; kind: string; value: number; status: string; used_count: number; expires_at: string | null; sent_at: string | null; source: string }[];
}

export default function CustomerPage() {
  const id = Number(useParams().id);
  const me = useStaff();
  const q = useQuery({ queryKey: qk.customers.detail(id), queryFn: ({ signal }) => api.get<Customer>(`/customers/${id}`, { signal }), staleTime: 30_000 });
  const block = useAction(blockCustomer);
  const unblock = useAction(unblockCustomer);
  const [blockOpen, setBlockOpen] = useState(false);
  const [unblockOpen, setUnblockOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [extending, setExtending] = useState<Customer['codes'][number] | null>(null);

  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  const canEdit = can(me, 'customers', 'edit');

  return (
    <>
      <PageHeader
        back={{ to: '/customers', label: 'Customers' }}
        title={
          <span className="flex items-center gap-3">
            {c.name} {c.is_blocked && <Badge tone="danger">Blocked</Badge>}
          </span>
        }
        description={`Customer since ${dateOnly(c.first_order_at)}`}
        actions={
          <>
            <a href={`tel:${c.phone}`} className="inline-flex h-8 items-center gap-2 rounded-sm border border-line-strong bg-card px-3 text-[13px] font-medium hover:bg-muted">
              <Phone className="size-4" /> Call
            </a>
            <a href={whatsappUrl(c.phone, '')} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-sm border border-line-strong bg-card px-3 text-[13px] font-medium hover:bg-muted">
              <MessageCircle className="size-4" /> WhatsApp
            </a>
            {c.email && canEdit && (
              <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => setEmailOpen(true)}>
                Email
              </Button>
            )}
            {canEdit &&
              (c.is_blocked ? (
                <Button size="sm" variant="outline" icon={<ShieldCheck className="size-4" />} onClick={() => setUnblockOpen(true)}>
                  Unblock
                </Button>
              ) : (
                <Button size="sm" variant="danger" icon={<ShieldOff className="size-4" />} onClick={() => setBlockOpen(true)}>
                  Block
                </Button>
              ))}
          </>
        }
      />
      {c.is_blocked && (
        <div className="mb-4">
          <InlineAlert tone="danger">
            Blocked {relative(c.blocked_at)}
            {c.block_reason ? `: “${c.block_reason}”` : ''}. They cannot order online and are left out of campaigns.
          </InlineAlert>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Fig label="Orders" value={c.order_count} />
        <Fig label="Delivered" value={c.delivered_count} />
        <Fig label="Refused" value={c.refused_count} danger={c.refused_count > 0} />
        <Fig label="Total spent" value={money(c.total_spent_cents)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Orders" padded={false} className="lg:col-span-2">
          {c.orders.length ? (
            <ul className="divide-y divide-line">
              {c.orders.map((o) => (
                <li key={o.id}>
                  {/* below sm the row has two lines: number, status and total, then the date */}
                  <Link to={`/orders/${o.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 hover:bg-surface sm:flex-nowrap sm:px-5">
                    <span className="order-1 font-medium sm:w-24">{o.number}</span>
                    <span className="order-1">
                      <StatusBadge status={o.status} />
                    </span>
                    <span className="order-2 ml-auto text-right text-sm tabular sm:order-3 sm:ml-0 sm:w-20">{money(o.total_cents)}</span>
                    <span className="order-3 basis-full text-[12px] text-ink-3 sm:order-2 sm:ml-auto sm:basis-auto">{dateTime(o.placed_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No orders" />
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Contact">
            <DL
              items={[
                ['Phone', <span className="tabular">{c.phone}</span>],
                ['Email', c.email ? <span>{c.email}{c.email_opt_out_at && <span className="ml-1 text-[12px] text-ink-3">(no offers by email)</span>}</span> : <span className="text-ink-3">Not given</span>],
                ['Last order', relative(c.last_order_at)],
              ]}
            />
          </Card>
          <Card title="Addresses" padded={false}>
            {c.addresses.length ? (
              <ul className="divide-y divide-line">
                {c.addresses.map((a) => (
                  <li key={a.id} className="px-4 py-2.5 text-sm sm:px-5">
                    <p className="whitespace-pre-line">{a.address}</p>
                    <p className="text-[12px] text-ink-3">
                      {a.area} · used {relative(a.last_used_at)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No addresses" />
            )}
          </Card>
          <Card title="Codes" padded={false}>
            {c.codes.length ? (
              <ul className="divide-y divide-line">
                {c.codes.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:px-5">
                    <code className="text-[13px] font-semibold">{k.code}</code>
                    <span className="text-[12px] text-ink-2">{rewardText(k.kind, k.value)}</span>
                    <span className="ml-auto flex items-center gap-2">
                      {k.used_count > 0 ? <Badge tone="ok">Used</Badge> : <Badge tone={k.status === 'active' ? 'info' : k.status === 'expired' ? 'outline' : 'neutral'}>{k.status[0]!.toUpperCase() + k.status.slice(1)}</Badge>}
                      {can(me, 'codes_loyalty', 'edit') && k.used_count === 0 && canExtend(k) && (
                        <Button size="sm" variant="outline" onClick={() => setExtending(k)}>
                          Extend
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No codes" />
            )}
          </Card>
        </div>
      </div>
      <ConfirmDialog
        open={blockOpen}
        onOpenChange={setBlockOpen}
        title={`Block ${c.name}?`}
        description="They will not be able to place orders online and are left out of campaigns."
        confirmLabel="Block"
        danger
        reason={{ label: 'Reason', required: true, placeholder: 'e.g. refused three deliveries' }}
        onConfirm={(reason) => block.run({ id: c.id, reason }).then(Boolean)}
      />
      <ConfirmDialog
        open={unblockOpen}
        onOpenChange={setUnblockOpen}
        title={`Unblock ${c.name}?`}
        description="They can order again, and their refusal count starts again from zero."
        confirmLabel="Unblock"
        onConfirm={() => unblock.run({ id: c.id }).then(Boolean)}
      />
      <ExtendCodeDialog key={extending?.id ?? 0} code={extending} onClose={() => setExtending(null)} />
      {c.email && <CustomerEmailDialog customer={c} storeName={me.store.name} open={emailOpen} onOpenChange={setEmailOpen} />}
    </>
  );
}

function Fig({ label, value, danger }: { label: string; value: React.ReactNode; danger?: boolean }) {
  return (
    <div className="rounded-md border border-line bg-card p-4">
      <p className="text-[12px] text-ink-2">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular ${danger ? 'text-danger' : ''}`}>{value}</p>
    </div>
  );
}
