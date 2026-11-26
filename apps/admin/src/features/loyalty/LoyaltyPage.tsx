import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useStoreConfig } from '../../domain/storeConfig.ts';
import { dateTime, money, num } from '../../lib/format.ts';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Field, MoneyInput, NumberInput, Segmented, Select, Switch, TextField } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { rewardText } from '../orders/types.ts';

type RewardKind = 'percent' | 'fixed' | 'free_delivery';
interface Rule {
  id: number;
  name: string;
  kind: 'next_order' | 'milestone';
  order_number: number | null;
  reward_kind: RewardKind;
  reward_value: number;
  min_order_cents: number | null;
  valid_days: number;
  is_active: boolean;
}
interface RuleBody {
  name: string;
  kind: Rule['kind'];
  orderNumber: number | null;
  rewardKind: RewardKind;
  rewardValue: number;
  minOrderCents: number | null;
  validDays: number;
  isActive: boolean;
}
interface Filter {
  minDeliveredOrders: number;
  minSpentCents: number;
  inactiveDays?: number;
  areaId?: number;
}
interface Campaign {
  id: number;
  name: string;
  filter_json: Filter;
  reward_kind: RewardKind;
  reward_value: number;
  min_order_cents: number | null;
  valid_days: number;
  issued_count: number;
  created_at: string;
}

const saveRule = defineAction({
  id: 'loyalty.saveRule',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id?: number; body: RuleBody }) => `${i.id ? 'Update' : 'Create'} loyalty rule “${i.body.name}”`,
  run: (i: { id?: number; body: RuleBody }) => (i.id ? api.put<Rule>(`/loyalty/rules/${i.id}`, i.body) : api.post<Rule>('/loyalty/rules', i.body)),
  invalidates: () => [qk.loyalty.rules],
  success: (_o, i) => (i.id ? 'Rule saved' : 'Rule created'),
});
const createCampaign = defineAction({
  id: 'loyalty.createCampaign',
  area: 'codes_loyalty',
  level: 'edit',
  confirm: 'always',
  describe: (i: { name: string; rewardKind: RewardKind; rewardValue: number }) => `Campaign “${i.name}”: ${rewardText(i.rewardKind, i.rewardValue)} for matching customers`,
  run: (i: { name: string; filter: Filter; rewardKind: RewardKind; rewardValue: number; minOrderCents: number | null; validDays: number }) => api.post<Campaign>('/loyalty/campaigns', i),
  invalidates: () => [qk.loyalty.campaigns, qk.codes.all],
  success: (o) => `${num(o.issued_count)} codes created for “${o.name}”`,
});

const toBody = (r: Rule): RuleBody => ({ name: r.name, kind: r.kind, orderNumber: r.order_number, rewardKind: r.reward_kind, rewardValue: r.reward_value, minOrderCents: r.min_order_cents, validDays: r.valid_days, isActive: r.is_active });

export default function LoyaltyPage() {
  const me = useStaff();
  const canEdit = can(me, 'codes_loyalty', 'edit');
  const rules = useQuery({ queryKey: qk.loyalty.rules, queryFn: ({ signal }) => api.get<{ items: Rule[] }>('/loyalty/rules', { signal }).then((r) => r.items), staleTime: 5 * 60_000 });
  const campaigns = useQuery({ queryKey: qk.loyalty.campaigns, queryFn: ({ signal }) => api.get<{ items: Campaign[] }>('/loyalty/campaigns', { signal }).then((r) => r.items), staleTime: 60_000 });
  const save = useAction(saveRule);
  const [editing, setEditing] = useState<{ id?: number; body: RuleBody } | null>(null);
  const [campaignOpen, setCampaignOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Loyalty"
        description="Personal codes sent after delivery, and campaigns for chosen customers."
        actions={
          <ButtonLink to="/codes?source=loyalty&sent=false" variant="outline">
            Codes waiting to be sent
          </ButtonLink>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Rules"
          padded={false}
          actions={
            canEdit && (
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setEditing({ body: { name: '', kind: 'milestone', orderNumber: 3, rewardKind: 'percent', rewardValue: 15, minOrderCents: null, validDays: 30, isActive: true } })}>
                Add rule
              </Button>
            )
          }
        >
          {rules.error ? (
            <ErrorState error={rules.error} onRetry={() => rules.refetch()} />
          ) : !rules.data ? (
            <div className="space-y-2 p-5">{Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : rules.data.length ? (
            <ul className="divide-y divide-line">
              {rules.data.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-medium">
                      {r.name} {!r.is_active && <Badge>Off</Badge>}
                    </p>
                    <p className="text-[13px] text-ink-2">
                      {r.kind === 'next_order' ? 'After every delivered order' : `On the ${ordinal(r.order_number ?? 0)} delivered order`}: {rewardText(r.reward_kind, r.reward_value)}
                      {r.min_order_cents ? ` on orders over ${money(r.min_order_cents)}` : ''}, valid {r.valid_days} days
                    </p>
                  </div>
                  {canEdit && (
                    <>
                      <Switch checked={r.is_active} ariaLabel={`${r.name} active`} onChange={(on) => save.run({ id: r.id, body: { ...toBody(r), isActive: on } }, { silent: true })} />
                      <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setEditing({ id: r.id, body: toBody(r) })} aria-label={`Edit ${r.name}`} />
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No loyalty rules" description="Add a rule to reward customers after delivery." />
          )}
        </Card>

        <Card
          title="Campaigns"
          padded={false}
          actions={
            canEdit && (
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setCampaignOpen(true)}>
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
              {campaigns.data.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{c.name}</p>
                    <p className="text-[13px] text-ink-2">
                      {rewardText(c.reward_kind, c.reward_value)} · {describeFilter(c.filter_json)} · {dateTime(c.created_at)}
                    </p>
                  </div>
                  <Link to="/codes?source=campaign" className="text-right text-sm hover:underline">
                    <span className="font-semibold tabular">{num(c.issued_count)}</span>
                    <span className="block text-[12px] text-ink-3">codes</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No campaigns yet" description="Send a gift code to loyal or inactive customers." />
          )}
        </Card>
      </div>
      {editing && <RuleDialog initial={editing} onClose={() => setEditing(null)} />}
      {campaignOpen && <CampaignDialog onClose={() => setCampaignOpen(false)} />}
    </>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

function describeFilter(f: Filter): string {
  const parts: string[] = [];
  if (f.minDeliveredOrders) parts.push(`${f.minDeliveredOrders}+ delivered`);
  if (f.minSpentCents) parts.push(`spent ${money(f.minSpentCents)}+`);
  if (f.inactiveDays) parts.push(`no order in ${f.inactiveDays} days`);
  return parts.join(', ') || 'all customers';
}

function RewardFields({ kind, value, min, onKind, onValue, onMin }: { kind: RewardKind; value: number; min: number | null; onKind: (k: RewardKind) => void; onValue: (v: number) => void; onMin: (v: number | null) => void }) {
  return (
    <>
      <Field label="Reward">
        <Segmented
          ariaLabel="Reward"
          value={kind}
          onChange={onKind}
          options={[
            { value: 'percent', label: 'Percent' },
            { value: 'fixed', label: 'Amount' },
            { value: 'free_delivery', label: 'Free delivery' },
          ]}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {kind === 'percent' && (
          <Field label="Percent off">
            <NumberInput value={value} onChange={(n) => onValue(n ?? 0)} min={0} max={100} />
          </Field>
        )}
        {kind === 'fixed' && (
          <Field label="Amount off">
            <MoneyInput value={value} onChange={(c) => onValue(c ?? 0)} />
          </Field>
        )}
        <Field label="Minimum order" optional>
          <MoneyInput value={min} onChange={onMin} />
        </Field>
      </div>
    </>
  );
}

function RuleDialog({ initial, onClose }: { initial: { id?: number; body: RuleBody }; onClose: () => void }) {
  const save = useAction(saveRule);
  const [b, setB] = useState<RuleBody>(initial.body);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<RuleBody>) => setB((x) => ({ ...x, ...p }));
  async function submit() {
    setError(null);
    if (!b.name.trim()) return setError('Give the rule a name.');
    if (b.kind === 'milestone' && !b.orderNumber) return setError('Choose which delivered order earns the reward.');
    if (b.rewardKind !== 'free_delivery' && b.rewardValue < 1) return setError('Enter the reward.');
    if (b.rewardKind === 'percent' && b.rewardValue > 100) return setError('A percentage cannot be over 100.');
    const r = await save.run({ id: initial.id, body: { ...b, name: b.name.trim(), orderNumber: b.kind === 'milestone' ? b.orderNumber : null, rewardValue: b.rewardKind === 'free_delivery' ? 0 : b.rewardValue } });
    if (r) onClose();
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={initial.id ? 'Edit rule' : 'New loyalty rule'}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.pending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Name" value={b.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="Third order reward" />
        <Field label="When">
          <Segmented
            ariaLabel="When"
            value={b.kind}
            onChange={(kind) => set({ kind })}
            options={[
              { value: 'next_order', label: 'After every delivery' },
              { value: 'milestone', label: 'On a milestone' },
            ]}
          />
        </Field>
        {b.kind === 'milestone' && (
          <Field label="On delivered order number" hint="For example 3 = the customer's third delivered order">
            <NumberInput value={b.orderNumber} onChange={(orderNumber) => set({ orderNumber })} min={1} max={1000} className="w-28" />
          </Field>
        )}
        <RewardFields kind={b.rewardKind} value={b.rewardValue} min={b.minOrderCents} onKind={(rewardKind) => set({ rewardKind, rewardValue: rewardKind === 'percent' ? 10 : rewardKind === 'fixed' ? 500 : 0 })} onValue={(rewardValue) => set({ rewardValue })} onMin={(minOrderCents) => set({ minOrderCents })} />
        <Field label="Valid for (days)">
          <NumberInput value={b.validDays} onChange={(n) => set({ validDays: n ?? 30 })} min={1} max={365} className="w-28" />
        </Field>
        <Switch checked={b.isActive} onChange={(isActive) => set({ isActive })} label="Active" />
      </div>
    </Dialog>
  );
}

function CampaignDialog({ onClose }: { onClose: () => void }) {
  const create = useAction(createCampaign);
  const areas = useStoreConfig();
  const [name, setName] = useState('');
  const [filter, setFilter] = useState<Filter>({ minDeliveredOrders: 1, minSpentCents: 0 });
  const [reward, setReward] = useState<{ kind: RewardKind; value: number; min: number | null; days: number }>({ kind: 'percent', value: 15, min: null, days: 30 });
  const [count, setCount] = useState<number | null>(null);
  const [counting, setCounting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  // live count of matching customers
  useEffect(() => {
    const ctl = new AbortController();
    setCounting(true);
    const t = setTimeout(() => {
      api
        .post<{ customers: number }>('/loyalty/campaigns/preview', { filter }, { signal: ctl.signal })
        .then((r) => setCount(r.customers))
        .catch(() => setCount(null))
        .finally(() => setCounting(false));
    }, 300);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [filter]);

  async function submit() {
    setError(null);
    if (!name.trim()) return setError('Give the campaign a name.');
    if (reward.kind !== 'free_delivery' && reward.value < 1) return setError('Enter the reward.');
    if (!count) return setError('No customers match these filters.');
    if (!confirm) return setConfirm(true);
    const r = await create.run({ name: name.trim(), filter, rewardKind: reward.kind, rewardValue: reward.kind === 'free_delivery' ? 0 : reward.value, minOrderCents: reward.min, validDays: reward.days });
    if (r) onClose();
    else setConfirm(false);
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New campaign"
      description="Creates one personal, single-use code for every matching customer. You send them from Promo codes."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => (confirm ? setConfirm(false) : onClose())}>
            {confirm ? 'Back' : 'Cancel'}
          </Button>
          <Button loading={create.pending} onClick={submit} disabled={counting && count === null}>
            {confirm ? `Yes, create ${num(count ?? 0)} codes` : 'Create codes'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {confirm && <InlineAlert tone="warn">This creates {num(count ?? 0)} codes now. They are not sent until you send them.</InlineAlert>}
        <TextField label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Win back December" />
        <div className="rounded-sm border border-line p-4">
          <p className="mb-3 text-[13px] font-medium">Who gets a code</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Delivered orders, at least">
              <NumberInput value={filter.minDeliveredOrders} onChange={(n) => setFilter((f) => ({ ...f, minDeliveredOrders: n ?? 0 }))} min={0} max={1000} />
            </Field>
            <Field label="Spent at least">
              <MoneyInput value={filter.minSpentCents || null} onChange={(c) => setFilter((f) => ({ ...f, minSpentCents: c ?? 0 }))} />
            </Field>
            <Field label="No order in the last (days)" optional>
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
          <p className="mt-3 flex items-center gap-2 text-sm" aria-live="polite">
            <Users className="size-4" />
            {counting && count === null ? 'Counting…' : <span><span className="font-semibold tabular">{num(count ?? 0)}</span> matching customers (blocked customers are left out)</span>}
          </p>
        </div>
        <RewardFields kind={reward.kind} value={reward.value} min={reward.min} onKind={(kind) => setReward((r) => ({ ...r, kind, value: kind === 'percent' ? 15 : kind === 'fixed' ? 500 : 0 }))} onValue={(value) => setReward((r) => ({ ...r, value }))} onMin={(min) => setReward((r) => ({ ...r, min }))} />
        <Field label="Valid for (days)">
          <NumberInput value={reward.days} onChange={(n) => setReward((r) => ({ ...r, days: n ?? 30 }))} min={1} max={365} className="w-28" />
        </Field>
      </div>
    </Dialog>
  );
}
