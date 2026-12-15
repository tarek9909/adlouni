import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Mail, MessageCircle, Plus, RotateCcw, Send, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { defineAction, useAction } from '../../data/actions.ts';
import { ApiError, api, errorMessage } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useStoreConfig } from '../../domain/storeConfig.ts';
import { cx, dateTime, money, num, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Field, MoneyInput, NumberInput, Segmented, Select, Switch, TextField } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, Skeleton, TabBar } from '../../ui/layout.tsx';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';
import { rewardText } from '../orders/types.ts';
import { emailCampaignRecipient, emailWhatsappList, useEmailOn } from '../messages/email.tsx';

export type RewardKind = 'percent' | 'fixed' | 'free_delivery';
export interface Filter {
  minDeliveredOrders: number;
  minSpentCents: number;
  inactiveDays?: number;
  areaId?: number;
}
type Status = 'queued' | 'issuing' | 'sending' | 'done' | 'failed';
export interface Campaign {
  id: number;
  name: string;
  filter_json: Filter;
  code_mode: 'personal' | 'shared';
  shared_code: string | null;
  send_email: number | boolean;
  status: Status;
  reward_kind: RewardKind;
  reward_value: number;
  min_order_cents: number | null;
  valid_days: number;
  issued_count: number;
  recipient_count: number;
  emailed_count: number;
  email_failed_count: number;
  whatsapp_count: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}
interface Recipient {
  id: number;
  customer_id: number;
  name: string;
  phone: string;
  email: string | null;
  channel: 'email' | 'whatsapp';
  status: 'pending' | 'sent' | 'failed';
  error: string | null;
  sent_at: string | null;
  code: string | null;
  used_count: number | null;
  /** the customer's email now (r.email is the one the campaign used) */
  customer_email?: string | null;
  email_opt_out_at?: string | null;
}
interface Preview {
  customers: number;
  byEmail: number;
  byWhatsapp: number;
  emailMode: 'gmail' | 'server' | 'test' | 'off';
  people: { id: number; name: string; phone: string; email: string | null; delivered_count: number; total_spent_cents: number; last_order_at: string | null; channel: 'email' | 'whatsapp' }[];
}
interface CreateBody {
  name: string;
  filter: Filter;
  codeMode: 'personal' | 'shared';
  sharedCode?: string;
  rewardKind: RewardKind;
  rewardValue: number;
  minOrderCents: number | null;
  validDays: number;
  sendEmail: boolean;
}

const campaignKey = (id: number) => ['loyalty', 'campaign', id] as const;
const RUNNING: Status[] = ['queued', 'issuing', 'sending'];

const createCampaign = defineAction({
  id: 'loyalty.createCampaign',
  area: 'codes_loyalty',
  level: 'edit',
  confirm: 'always',
  describe: (i: CreateBody) => `Campaign “${i.name}”: ${rewardText(i.rewardKind, i.rewardValue)} for matching customers`,
  run: (i: CreateBody) => api.post<Campaign>('/loyalty/campaigns', i),
  invalidates: () => [qk.loyalty.campaigns, qk.codes.all],
  success: (o) => `“${o.name}” started. Codes are being created and sent.`,
});
const retryCampaign = defineAction({
  id: 'loyalty.retryCampaign',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id: number }) => `Retry campaign #${i.id}`,
  run: (i: { id: number }) => api.post<Campaign>(`/loyalty/campaigns/${i.id}/retry`),
  invalidates: (i) => [qk.loyalty.campaigns, campaignKey(i.id)],
  success: () => 'Sending again',
});

/** One WhatsApp send: opens the customer's link and marks the recipient as sent. Run through useAction so a double click sends once. */
export const sendWhatsappRecipient = defineAction({
  id: 'loyalty.whatsappRecipient',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { campaignId: number; recipientId: number; name: string }) => `Send ${i.name} their code on WhatsApp`,
  run: (i: { campaignId: number; recipientId: number; name: string }) => api.post<{ url: string }>(`/loyalty/campaigns/${i.campaignId}/recipients/${i.recipientId}/whatsapp`),
  invalidates: (i) => [campaignKey(i.campaignId), qk.loyalty.campaigns],
  success: false,
});

export function describeFilter(f: Filter): string {
  const parts: string[] = [];
  if (f.minDeliveredOrders) parts.push(`${f.minDeliveredOrders}+ delivered`);
  if (f.minSpentCents) parts.push(`spent ${money(f.minSpentCents)}+`);
  if (f.inactiveDays) parts.push(`no order in ${f.inactiveDays} days`);
  if (f.areaId) parts.push('one area');
  return parts.join(', ') || 'all customers';
}

function StatusBadge({ c }: { c: Campaign }) {
  if (c.status === 'done') return <Badge tone="ok">Done</Badge>;
  if (c.status === 'failed') return <Badge tone="danger">Stopped</Badge>;
  return <Badge tone="info">{c.status === 'sending' ? 'Sending' : 'Creating codes'}</Badge>;
}

function Bar({ value, total, tone = 'ink' }: { value: number; total: number; tone?: 'ink' | 'danger' }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-[width] duration-500', tone === 'danger' ? 'bg-danger' : 'bg-primary')} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** The campaigns card on the Loyalty page: each campaign with its progress. */
export function CampaignsCard({ canEdit }: { canEdit: boolean }) {
  const campaigns = useQuery({
    queryKey: qk.loyalty.campaigns,
    queryFn: ({ signal }) => api.get<{ items: Campaign[] }>('/loyalty/campaigns', { signal }).then((r) => r.items),
    staleTime: 30_000,
    // keep the progress moving while one is running
    refetchInterval: (q) => (q.state.data?.some((c) => RUNNING.includes(c.status)) ? 2000 : false),
  });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Card
      title="Campaigns"
      padded={false}
      actions={
        canEdit && (
          <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            New campaign
          </Button>
        )
      }
    >
      {campaigns.error ? (
        <ErrorState error={campaigns.error} onRetry={() => campaigns.refetch()} />
      ) : !campaigns.data ? (
        <div className="space-y-2 p-5">{Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : campaigns.data.length ? (
        <ul className="divide-y divide-line">
          {campaigns.data.map((c) => {
            const emailTotal = c.recipient_count - c.whatsapp_count;
            return (
              <li key={c.id}>
                <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface sm:px-5" onClick={() => setOpen(c.id)}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-medium">
                      <span className="truncate">{c.name}</span> <StatusBadge c={c} />
                    </p>
                    <p className="truncate text-[13px] text-ink-2">
                      {rewardText(c.reward_kind, c.reward_value)} · {c.code_mode === 'shared' ? `one code ${c.shared_code ?? ''}` : 'a code each'} · {describeFilter(c.filter_json)} · {dateTime(c.created_at)}
                    </p>
                    {RUNNING.includes(c.status) && (
                      <div className="mt-2 max-w-xs">
                        <Bar value={c.status === 'issuing' ? c.issued_count : c.emailed_count + c.email_failed_count} total={c.status === 'issuing' ? c.recipient_count : emailTotal} />
                      </div>
                    )}
                  </div>
                  <div className="text-right text-[12px] text-ink-3 tabular">
                    <p>
                      <span className="text-sm font-semibold text-ink">{num(c.recipient_count)}</span> customers
                    </p>
                    {emailTotal > 0 && (
                      <p>
                        {num(c.emailed_count)} emailed{c.email_failed_count ? <span className="text-danger"> · {num(c.email_failed_count)} failed</span> : null}
                      </p>
                    )}
                    {c.whatsapp_count > 0 && <p>{num(c.whatsapp_count)} on WhatsApp</p>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title="No campaigns yet" description="Send a gift code to all your customers, your best ones, or the ones who stopped ordering." />
      )}
      {creating && (
        <CampaignWizard
          onClose={() => setCreating(false)}
          onStarted={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      )}
      {open !== null && <CampaignDetail id={open} canEdit={canEdit} onClose={() => setOpen(null)} />}
    </Card>
  );
}

const STEPS = ['Who', 'Check the list', 'The gift', 'Send'] as const;

/** New campaign, in four steps: who → see them → what they get → send. */
function CampaignWizard({ onClose, onStarted }: { onClose: () => void; onStarted: (id: number) => void }) {
  const create = useAction(createCampaign);
  const areas = useStoreConfig();
  const [step, setStep] = useState(0);
  const [who, setWho] = useState<'all' | 'ordered' | 'custom'>('all');
  const [filter, setFilter] = useState<Filter>({ minDeliveredOrders: 0, minSpentCents: 0 });
  const [b, setB] = useState({ name: '', codeMode: 'personal' as 'personal' | 'shared', sharedCode: '', kind: 'percent' as RewardKind, value: 15, min: null as number | null, days: 30, sendEmail: true });
  const set = (p: Partial<typeof b>) => setB((x) => ({ ...x, ...p }));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effective: Filter = who === 'all' ? { minDeliveredOrders: 0, minSpentCents: 0 } : who === 'ordered' ? { minDeliveredOrders: 1, minSpentCents: 0 } : filter;
  const filterKey = JSON.stringify(effective);
  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    const t = setTimeout(() => {
      void (async () => {
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const result = await api.post<Preview>(
                '/loyalty/campaigns/preview',
                { filter: JSON.parse(filterKey) as Filter, limit: 200 },
                { signal: ctl.signal },
              );
              if (!ctl.signal.aborted) {
                setPreview(result);
                setError(null);
              }
              return;
            } catch (e) {
              if (ctl.signal.aborted) return;
              const temporaryGatewayError = e instanceof ApiError && (e.status === 502 || e.status === 503);
              if (!temporaryGatewayError || attempt === 2) {
                setError(errorMessage(e));
                return;
              }
              await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
            }
          }
        } finally {
          if (!ctl.signal.aborted) setLoading(false);
        }
      })();
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [filterKey]);

  const emailOff = preview?.emailMode === 'off';
  const byEmail = b.sendEmail && !emailOff ? (preview?.byEmail ?? 0) : 0;
  const byWhatsapp = (preview?.customers ?? 0) - byEmail;

  function next() {
    setError(null);
    if (step === 0 && !preview?.customers) return setError('No customers match these choices.');
    if (step === 2) {
      if (!b.name.trim()) return setError('Give the campaign a name (only you see it).');
      if (b.kind !== 'free_delivery' && b.value < 1) return setError('Enter the discount.');
      if (b.kind === 'percent' && b.value > 100) return setError('A percentage cannot be over 100.');
      if (b.codeMode === 'shared' && b.sharedCode && !/^[A-Z0-9-]{4,40}$/.test(b.sharedCode)) return setError('The code can use 4-40 letters, digits or dashes.');
    }
    setStep((s) => s + 1);
  }

  async function send() {
    const r = await create.run(
      {
        name: b.name.trim(),
        filter: effective,
        codeMode: b.codeMode,
        sharedCode: b.codeMode === 'shared' && b.sharedCode ? b.sharedCode : undefined,
        rewardKind: b.kind,
        rewardValue: b.kind === 'free_delivery' ? 0 : b.value,
        minOrderCents: b.min,
        validDays: b.days,
        sendEmail: b.sendEmail && !emailOff,
      },
      { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) },
    );
    if (r) onStarted(r.id);
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New campaign"
      description={
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {STEPS.map((s, i) => (
            <span key={s} className={cx('text-[12px]', i === step ? 'font-semibold text-ink' : i < step ? 'text-ink-2' : 'text-ink-3')}>
              {i + 1}. {s}
            </span>
          ))}
        </span>
      }
      size="lg"
      footer={
        <>
          <Button variant="outline" icon={step ? <ArrowLeft className="size-4" /> : undefined} onClick={() => (step ? setStep(step - 1) : onClose())}>
            {step ? 'Back' : 'Cancel'}
          </Button>
          {step < 3 ? (
            <Button onClick={next} disabled={loading && !preview}>
              Next <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button icon={<Send className="size-4" />} loading={create.pending} onClick={send}>
              Send to {num(preview?.customers ?? 0)} customers
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}

        {step === 0 && (
          <>
            <Field label="Who gets the gift">
              <Segmented
                ariaLabel="Who gets the gift"
                value={who}
                onChange={setWho}
                options={[
                  { value: 'all', label: 'Everyone' },
                  { value: 'ordered', label: 'Received an order' },
                  { value: 'custom', label: 'Choose…' },
                ]}
              />
            </Field>
            {who === 'custom' && (
              <div className="grid gap-4 rounded-sm border border-line p-4 sm:grid-cols-2">
                <Field label="Delivered orders, at least">
                  <NumberInput value={filter.minDeliveredOrders} onChange={(n) => setFilter((f) => ({ ...f, minDeliveredOrders: n ?? 0 }))} min={0} max={1000} />
                </Field>
                <Field label="Spent at least" optional>
                  <MoneyInput value={filter.minSpentCents || null} onChange={(c) => setFilter((f) => ({ ...f, minSpentCents: c ?? 0 }))} />
                </Field>
                <Field label="No order in the last (days)" optional hint="To win back quiet customers">
                  <NumberInput value={filter.inactiveDays ?? null} onChange={(n) => setFilter((f) => ({ ...f, inactiveDays: n || undefined }))} min={1} max={3650} />
                </Field>
                <Field label="Delivery area" optional>
                  <Select value={filter.areaId ?? ''} onChange={(e) => setFilter((f) => ({ ...f, areaId: e.target.value ? Number(e.target.value) : undefined }))}>
                    <option value="">Any area</option>
                    {areas.data?.deliveryAreas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
            <Reach preview={preview} loading={loading} byEmail={preview?.byEmail ?? 0} emailOff={emailOff} />
          </>
        )}

        {step === 1 && preview && (
          <>
            <Reach preview={preview} loading={loading} byEmail={preview.byEmail} emailOff={emailOff} />
            <div className="max-h-[46dvh] overflow-y-auto rounded-sm border border-line">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card text-left text-[12px] text-ink-3">
                  <tr className="border-b border-line">
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">Orders</th>
                    <th className="px-3 py-2 font-medium">Gets it by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {preview.people.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2">
                        <span className="block font-medium">{p.name}</span>
                        <span className="block text-[12px] text-ink-3 tabular">{p.email ?? p.phone}</span>
                      </td>
                      <td className="hidden px-3 py-2 text-[13px] text-ink-2 tabular sm:table-cell">
                        {p.delivered_count} · {money(p.total_spent_cents)}
                      </td>
                      <td className="px-3 py-2">{p.channel === 'email' ? <Badge tone="info">Email</Badge> : <Badge>WhatsApp</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.customers > preview.people.length && <p className="border-t border-line px-3 py-2 text-[12px] text-ink-3">…and {num(preview.customers - preview.people.length)} more (the top spenders are shown first)</p>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <Field label="Code">
              <Segmented
                ariaLabel="Code"
                value={b.codeMode}
                onChange={(codeMode) => set({ codeMode })}
                options={[
                  { value: 'personal', label: 'A personal code each' },
                  { value: 'shared', label: 'One code for everyone' },
                ]}
              />
            </Field>
            <p className="-mt-2 text-[12px] text-ink-3">
              {b.codeMode === 'personal'
                ? 'Each customer gets their own code that works once, only with their phone number. Safer: it cannot be shared on social media.'
                : 'Everyone gets the same code (for example SUMMER20). It works once per phone number, and anyone who sees it can use it.'}
            </p>
            {b.codeMode === 'shared' && <TextField label="The code" optional hint="Leave empty to make one up" value={b.sharedCode} maxLength={40} onChange={(e) => set({ sharedCode: e.target.value.toUpperCase().replace(/\s/g, '') })} placeholder="SUMMER20" />}
            <Field label="Discount">
              <Segmented
                ariaLabel="Discount"
                value={b.kind}
                onChange={(kind) => set({ kind, value: kind === 'percent' ? 15 : kind === 'fixed' ? 500 : 0 })}
                options={[
                  { value: 'percent', label: 'Percent' },
                  { value: 'fixed', label: 'Amount' },
                  { value: 'free_delivery', label: 'Free delivery' },
                ]}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              {b.kind === 'percent' && (
                <Field label="Percent off">
                  <NumberInput value={b.value} onChange={(n) => set({ value: n ?? 0 })} min={0} max={100} />
                </Field>
              )}
              {b.kind === 'fixed' && (
                <Field label="Amount off">
                  <MoneyInput value={b.value} onChange={(c) => set({ value: c ?? 0 })} />
                </Field>
              )}
              <Field label="Minimum order" optional>
                <MoneyInput value={b.min} onChange={(min) => set({ min })} />
              </Field>
              <Field label="Valid for (days)">
                <NumberInput value={b.days} onChange={(n) => set({ days: n ?? 30 })} min={1} max={365} />
              </Field>
            </div>
            <TextField label="Campaign name" hint="Only you see it" value={b.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="Win back December" />
            <Switch
              checked={b.sendEmail && !emailOff}
              disabled={emailOff}
              onChange={(sendEmail) => set({ sendEmail })}
              label="Email the codes automatically"
              description={emailOff ? <span>Connect a Gmail account in <Link className="underline" to="/settings#email">Settings</Link> first. Until then every code goes to the WhatsApp list.</span> : 'Customers without an email go to a WhatsApp list you send from.'}
            />
          </>
        )}

        {step === 3 && preview && (
          <div className="flex flex-col gap-3">
            <div className="rounded-sm border border-line p-4">
              <p className="font-serif text-lg font-semibold">{b.name}</p>
              <p className="mt-1 text-sm">
                {rewardText(b.kind, b.kind === 'free_delivery' ? 0 : b.value)}
                {b.min ? ` on orders of at least ${money(b.min)}` : ''}, valid {b.days} days ·{' '}
                {b.codeMode === 'personal' ? 'a personal code each' : `one code for everyone${b.sharedCode ? `: ${b.sharedCode}` : ''}`}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-sm border border-line p-4">
                <p className="flex items-center gap-2 text-[13px] text-ink-2">
                  <Mail className="size-4" /> Emailed automatically
                </p>
                <p className="mt-1 text-2xl font-semibold tabular">{num(byEmail)}</p>
              </div>
              <div className="rounded-sm border border-line p-4">
                <p className="flex items-center gap-2 text-[13px] text-ink-2">
                  <MessageCircle className="size-4" /> WhatsApp list (no email)
                </p>
                <p className="mt-1 text-2xl font-semibold tabular">{num(byWhatsapp)}</p>
              </div>
            </div>
            <p className="text-[12px] text-ink-3">
              Sending runs in the background, so you can close this window. {byEmail > 400 ? 'A normal Gmail account sends to about 500 people a day; if it hits the limit, the campaign stops and you press Retry the next day.' : ''}
            </p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Reach({ preview, loading, byEmail, emailOff }: { preview: Preview | null; loading: boolean; byEmail: number; emailOff: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm bg-muted px-3 py-2.5 text-sm" aria-live="polite">
      <Users className="size-4" />
      {loading && !preview ? (
        'Counting…'
      ) : (
        <>
          <span>
            <span className="font-semibold tabular">{num(preview?.customers ?? 0)}</span> customers
          </span>
          <span className="text-ink-2">{emailOff ? 'Email is not connected yet: all go to WhatsApp' : `${num(byEmail)} with an email · ${num((preview?.customers ?? 0) - byEmail)} by WhatsApp`}</span>
          <span className="text-[12px] text-ink-3">Blocked customers are left out.</span>
        </>
      )}
    </p>
  );
}

const PAGE = 50;

/** What an empty recipient list says: different when a filter hides the people than when there are none. */
export const emptyText = (filtered: boolean, tab: 'email' | 'whatsapp', sendEmail: boolean) =>
  filtered ? 'Everyone here has been sent.' : tab === 'email' ? (sendEmail ? 'Nobody in this campaign has an email.' : 'This campaign was not emailed.') : 'Everyone got it by email.';

/** One campaign: live progress, who got what, WhatsApp buttons for those without email, retry. */
export function CampaignDetail({ id, canEdit, onClose }: { id: number; canEdit: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'email' | 'whatsapp'>('email');
  const [onlyPending, setOnlyPending] = useState(false);
  const sendWa = useAction(sendWhatsappRecipient);
  const retry = useAction(retryCampaign);
  const mailOne = useAction(emailCampaignRecipient);
  const mailList = useAction(emailWhatsappList);
  const [confirmList, setConfirmList] = useState(false);
  const emailOn = useEmailOn();
  // one page of 50 recipients at a time; "Load more" asks for the next 50 (offset), with no upper limit
  const q = useInfiniteQuery({
    queryKey: [...campaignKey(id), tab, onlyPending],
    queryFn: ({ pageParam, signal }) =>
      api.get<Campaign & { used_count: number; whatsapp_emailable?: number; recipients: Recipient[]; hasMore: boolean }>(`/loyalty/campaigns/${id}`, { query: { channel: tab, status: onlyPending ? 'pending' : undefined, limit: PAGE, offset: pageParam }, signal }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.hasMore ? all.reduce((n, p) => n + p.recipients.length, 0) : undefined),
    refetchInterval: (s) => (s.state.data && RUNNING.includes(s.state.data.pages[0]!.status) ? 2000 : false),
    placeholderData: (prev) => prev,
  });
  // pick the tab that has people in it
  useEffect(() => {
    const first = q.data?.pages[0];
    if (first && tab === 'email' && first.recipient_count > 0 && first.recipient_count === first.whatsapp_count) setTab('whatsapp');
  }, [q.data, tab]);

  const c = q.data?.pages[0];
  const recipients = q.data?.pages.flatMap((p) => p.recipients) ?? [];
  const hasMore = !!q.hasNextPage;
  const emailTotal = c ? c.recipient_count - c.whatsapp_count : 0;

  async function whatsapp(r: Recipient) {
    // open the tab first so pop-up blockers allow it; a second click while this one runs does nothing
    if (sendWa.pending) return;
    const w = window.open('about:blank', '_blank');
    const out = await sendWa.run({ campaignId: id, recipientId: r.id, name: r.name });
    if (out && w) w.location.href = out.url;
    else if (out) window.location.href = out.url;
    else w?.close();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={c?.name ?? 'Campaign'} description={c ? `${rewardText(c.reward_kind, c.reward_value)} · ${describeFilter(c.filter_json)} · started ${relative(c.created_at)}` : undefined} size="xl">
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !c ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-sm border border-line p-3">
              <p className="flex items-center justify-between text-[12px] text-ink-3">
                Codes <StatusBadge c={c} />
              </p>
              <p className="mt-1 text-xl font-semibold tabular">
                {c.code_mode === 'shared' ? c.shared_code : `${num(c.issued_count)} / ${num(c.recipient_count)}`}
              </p>
              <p className="text-[12px] text-ink-3">{c.code_mode === 'shared' ? `one code for ${num(c.recipient_count)} customers` : 'a personal code each'} · used {num(c.used_count)} times</p>
            </div>
            <div className="rounded-sm border border-line p-3">
              <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
                <Mail className="size-3.5" /> Emailed
              </p>
              <p className="mt-1 text-xl font-semibold tabular">
                {num(c.emailed_count)} / {num(emailTotal)}
              </p>
              <Bar value={c.emailed_count} total={emailTotal} />
              {c.email_failed_count > 0 && <p className="mt-1 text-[12px] text-danger">{num(c.email_failed_count)} failed</p>}
            </div>
            <div className="rounded-sm border border-line p-3">
              <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
                <MessageCircle className="size-3.5" /> WhatsApp list
              </p>
              <p className="mt-1 text-xl font-semibold tabular">{num(c.whatsapp_count)}</p>
              <p className="text-[12px] text-ink-3">no email, or unsubscribed</p>
            </div>
          </div>
          {c.status === 'failed' && (
            <InlineAlert
              tone="danger"
              action={
                canEdit && (
                  <Button size="sm" variant="outline" icon={<RotateCcw className="size-4" />} loading={retry.pending} onClick={() => retry.run({ id })}>
                    Retry
                  </Button>
                )
              }
            >
              {c.error ?? 'The campaign stopped.'} The codes already sent stay sent.
            </InlineAlert>
          )}
          {c.status === 'done' && c.email_failed_count > 0 && canEdit && (
            <InlineAlert
              tone="warn"
              action={
                <Button size="sm" variant="outline" icon={<RotateCcw className="size-4" />} loading={retry.pending} onClick={() => retry.run({ id })}>
                  Try them again
                </Button>
              }
            >
              {num(c.email_failed_count)} emails could not be delivered.
            </InlineAlert>
          )}
          {c.status === 'done' && !c.email_failed_count && emailTotal > 0 && (
            <p className="flex items-center gap-2 text-[13px] text-ok">
              <CheckCircle2 className="size-4" /> All {num(emailTotal)} emails were sent {c.finished_at ? relative(c.finished_at) : ''}.
            </p>
          )}

          {canEdit && emailOn && !RUNNING.includes(c.status) && (c.whatsapp_emailable ?? 0) > 0 && (
            <InlineAlert
              tone="info"
              action={
                <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => setConfirmList(true)}>
                  Email them
                </Button>
              }
            >
              {num(c.whatsapp_emailable!)} {c.whatsapp_emailable === 1 ? 'customer' : 'customers'} on the WhatsApp list {c.whatsapp_emailable === 1 ? 'has' : 'have'} an email now. Send their codes by email instead.
            </InlineAlert>
          )}
          <ConfirmDialog
            open={confirmList}
            onOpenChange={setConfirmList}
            title={`Email ${num(c.whatsapp_emailable ?? 0)} customers?`}
            description="Their codes go out by email in the background, from the store Gmail. Customers you already sent on WhatsApp are left out."
            confirmLabel="Send emails"
            onConfirm={() => mailList.run({ campaignId: id, count: c.whatsapp_emailable ?? 0 }).then((r) => !!r)}
          />

          <div>
            <TabBar
              tabs={[
                { value: 'email', label: 'By email', count: emailTotal },
                { value: 'whatsapp', label: 'WhatsApp list', count: c.whatsapp_count },
              ]}
              value={tab}
              onChange={(v) => {
                setTab(v as 'email' | 'whatsapp');
              }}
            />
            <div className="mb-2 flex items-center justify-between gap-2">
              <Switch checked={onlyPending} onChange={setOnlyPending} label={tab === 'whatsapp' ? 'Only not sent yet' : 'Only waiting'} />
            </div>
            {recipients.length ? (
              <ul className="divide-y divide-line rounded-sm border border-line">
                {recipients.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.name}</p>
                      <p className="truncate text-[12px] text-ink-3 tabular">{r.channel === 'email' ? r.email : r.phone}</p>
                    </div>
                    {c.code_mode === 'personal' && r.code && <code className="rounded-xs bg-muted px-2 py-0.5 text-[12px] font-semibold">{r.code}</code>}
                    {r.used_count ? <Badge tone="ok">Used</Badge> : null}
                    {r.status === 'sent' ? (
                      <Badge tone="info">Sent {r.sent_at ? relative(r.sent_at) : ''}</Badge>
                    ) : r.status === 'failed' ? (
                      <Badge tone="danger" className="max-w-56 truncate">
                        <span title={r.error ?? ''}>Failed: {r.error}</span>
                      </Badge>
                    ) : r.channel === 'email' ? (
                      <Badge>Waiting</Badge>
                    ) : null}
                    {r.channel === 'whatsapp' && canEdit && (
                      <Button size="sm" variant="outline" icon={<MessageCircle className="size-4" />} onClick={() => whatsapp(r)}>
                        {r.status === 'sent' ? 'Again' : 'Send'}
                      </Button>
                    )}
                    {r.channel === 'whatsapp' && canEdit && emailOn && r.customer_email && !r.email_opt_out_at && (
                      <Button size="sm" variant="outline" icon={<Mail className="size-4" />} onClick={() => mailOne.run({ campaignId: id, recipientId: r.id, name: r.name })} title={`Email ${r.customer_email}`}>
                        Email
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-sm border border-line px-3 py-6 text-center text-[13px] text-ink-3">{emptyText(onlyPending, tab, !!c.send_email)}</p>
            )}
            {recipients.length > 0 && (
              <div className="mt-2 flex flex-col items-center gap-1">
                <p className="text-[12px] text-ink-3 tabular">{onlyPending ? `Showing ${num(recipients.length)}` : `Showing ${num(recipients.length)} of ${num(tab === 'email' ? emailTotal : c.whatsapp_count)}`}</p>
                {hasMore && (
                  <Button size="sm" variant="ghost" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                    Load more
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
