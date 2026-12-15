import { Download, Plus, Send } from 'lucide-react';
import { HowItWorks } from '../loyalty/HowItWorks.tsx';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { categoryOptions, useCategories } from '../../domain/catalog.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { dateOnly, localInputToIso, money, normalizePhone, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Checkbox, Field, MoneyInput, NumberInput, SearchInput, Segmented, Select, TextField , TextInput } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, InlineAlert, PageHeader } from '../../ui/layout.tsx';
import { Dialog, Menu } from '../../ui/overlay.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { markCodeSent } from '../orders/actions.ts';
import { rewardText } from '../orders/types.ts';
import { codeEmailable, emailCode, EmailDialog } from '../messages/email.tsx';
import { canExtend, ExtendCodeDialog } from './ExtendCode.tsx';

interface CodeRow {
  id: number;
  code: string;
  kind: 'percent' | 'fixed' | 'free_delivery';
  value: number;
  min_order_cents: number | null;
  used_count: number;
  max_uses: number | null;
  expires_at: string | null;
  phone: string | null;
  source: 'manual' | 'loyalty' | 'campaign' | 'welcome';
  status: 'active' | 'disabled' | 'expired';
  sent_at: string | null;
  created_at: string;
  customer_name: string | null;
  customer_email?: string | null;
  email_opt_out_at?: string | null;
}

interface CodeBase {
  kind: 'percent' | 'fixed' | 'free_delivery';
  value: number;
  minOrderCents: number | null;
  appliesTo: 'order' | 'categories';
  categoryIds: number[];
  startsAt: string | null;
  expiresAt: string | null;
  maxUses: number | null;
  maxUsesPerPhone: number | null;
}

const createCode = defineAction({
  id: 'codes.create',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: CodeBase & { code?: string }) => `Create code ${i.code ?? ''} (${rewardText(i.kind, i.value)})`,
  run: (i: CodeBase & { code?: string; phone?: string | null }) => api.post<CodeRow>('/codes', i),
  invalidates: () => [qk.codes.all],
  success: (o) => `Code ${o.code} created`,
});
const bulkCodes = defineAction({
  id: 'codes.bulk',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: CodeBase & { prefix: string; count: number }) => `Create ${i.count} codes starting ${i.prefix}-`,
  run: (i: CodeBase & { prefix: string; count: number }) => api.post<{ codes: string[]; csv: string }>('/codes/bulk', i),
  invalidates: () => [qk.codes.all],
  success: (o) => `${o.codes.length} codes created`,
});
const setCodeStatus = defineAction({
  id: 'codes.setStatus',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id: number; code: string; status: 'active' | 'disabled' }) => `${i.status === 'disabled' ? 'Disable' : 'Enable'} code ${i.code}`,
  run: (i: { id: number; code: string; status: 'active' | 'disabled' }) => api.patch<CodeRow>(`/codes/${i.id}`, { status: i.status }),
  invalidates: () => [qk.codes.all],
  success: (o) => `${o.code} is now ${o.status}`,
});

const SOURCE: Record<string, string> = { manual: 'Manual', loyalty: 'Loyalty', campaign: 'Campaign', welcome: 'Welcome' };
const STATUS_TONE = { active: 'ok', disabled: 'neutral', expired: 'outline' } as const;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CodesPage() {
  const me = useStaff();
  const canEdit = can(me, 'codes_loyalty', 'edit');
  const [f, setF] = useUrlState({ q: '', status: '', source: '', sent: '', new: '' });
  const query = useMemo(() => ({ q: f.q || undefined, status: f.status || undefined, source: f.source || undefined, sent: f.sent || undefined, limit: 50 }), [f.q, f.status, f.source, f.sent]);
  const list = useCursorList<CodeRow>(qk.codes.list(query), '/codes', query, { staleTime: 30_000 });
  const send = useAction(markCodeSent);
  const status = useAction(setCodeStatus);
  const [bulkOpen, setBulkOpen] = useState(false);
  const mail = useAction(emailCode);
  const [emailing, setEmailing] = useState<CodeRow | null>(null);
  const [extending, setExtending] = useState<CodeRow | null>(null);

  const sendCode = async (c: CodeRow) => {
    const w = window.open('about:blank', '_blank');
    const r = await send.run({ id: c.id, code: c.code });
    if (r && w) w.location.href = r.url;
    else w?.close();
  };

  const columns: Column<CodeRow>[] = [
    { key: 'code', header: 'Code', cell: (c) => <code className="font-semibold">{c.code}</code>, mobile: 'title' },
    { key: 'discount', header: 'Discount', cell: (c) => `${rewardText(c.kind, c.value)}${c.min_order_cents ? ` on orders of at least ${money(c.min_order_cents)}` : ''}`, mobile: 'meta' },
    { key: 'used', header: 'Used', cell: (c) => `${c.used_count}${c.max_uses ? ` / ${c.max_uses}` : ''}`, align: 'right', mobile: 'side' },
    { key: 'expires', header: 'Expires', cell: (c) => (c.expires_at ? dateOnly(c.expires_at) : 'Never'), mobile: 'meta' },
    {
      key: 'who',
      header: 'For',
      cell: (c) =>
        c.phone ? (
          <span className="text-[13px]">
            {c.customer_name ?? ''} <span className="text-ink-3 tabular">{c.phone}</span>
          </span>
        ) : (
          <span className="text-ink-3">Anyone</span>
        ),
      mobile: 'hide',
    },
    { key: 'source', header: 'Source', cell: (c) => SOURCE[c.source], mobile: 'hide' },
    {
      key: 'status',
      header: 'Status',
      cell: (c) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={STATUS_TONE[c.status]}>{c.status[0]!.toUpperCase() + c.status.slice(1)}</Badge>
          {c.phone && (c.sent_at ? <Badge tone="info">Sent {relative(c.sent_at)}</Badge> : <Badge tone="warn">Not sent</Badge>)}
        </span>
      ),
      mobile: 'extra',
    },
    ...(canEdit
      ? [
          {
            key: 'menu',
            header: <span className="sr-only">Actions</span>,
            className: 'w-10',
            mobile: 'extra' as const,
            cell: (c: CodeRow) => (
              <span onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1">
                {c.phone && c.status === 'active' && !c.sent_at && (
                  <Button size="sm" variant="outline" icon={<Send className="size-3.5" />} onClick={() => sendCode(c)}>
                    Send
                  </Button>
                )}
                <Menu
                  label={`Actions for ${c.code}`}
                  items={[
                    { label: c.sent_at ? 'Send again on WhatsApp' : 'Send on WhatsApp', hidden: !c.phone || c.status !== 'active', onSelect: () => sendCode(c) },
                    { label: c.sent_at ? 'Send again by email' : 'Send by email', hidden: !codeEmailable({ phone: c.phone, status: c.status, email: c.customer_email, optedOut: c.email_opt_out_at }), onSelect: () => setEmailing(c) },
                    { label: c.status === 'expired' ? 'Extend (makes it active again)' : 'Extend', hidden: !canExtend(c), onSelect: () => setExtending(c) },
                    { label: 'Disable', danger: true, hidden: c.status !== 'active', onSelect: () => status.run({ id: c.id, code: c.code, status: 'disabled' }) },
                    { label: 'Enable', hidden: c.status !== 'disabled', onSelect: () => status.run({ id: c.id, code: c.code, status: 'active' }) },
                    { label: 'Copy code', onSelect: () => navigator.clipboard.writeText(c.code).then(() => toast.success('Copied')) },
                  ]}
                />
              </span>
            ),
          },
        ]
      : []),
  ];

  const filtered = !!(f.q || f.status || f.source || f.sent);
  return (
    <>
      <PageHeader
        title="Promo codes"
        description="Codes customers type at checkout. To give a code to many customers at once, use a campaign on the Loyalty page."
        actions={
          canEdit && (
            <>
              <Button variant="outline" onClick={() => setBulkOpen(true)}>
                Create many
              </Button>
              <Button icon={<Plus className="size-4" />} onClick={() => setF({ new: '1' })}>
                New code
              </Button>
            </>
          )
        }
      />
      <HowItWorks here="codes" />
      <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:flex">
        <SearchInput className="sm:col-span-2 lg:w-64" value={f.q} onChange={(q) => setF({ q })} placeholder="Search code" />
        <Select aria-label="Status" className="lg:w-40" value={f.status} onChange={(e) => setF({ status: e.target.value })}>
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
          <option value="expired">Expired</option>
        </Select>
        <Select aria-label="Source" className="lg:w-40" value={f.source} onChange={(e) => setF({ source: e.target.value })}>
          <option value="">Any source</option>
          {Object.entries(SOURCE).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
        <Select aria-label="Sent" className="lg:w-48" value={f.sent} onChange={(e) => setF({ sent: e.target.value })}>
          <option value="">Sent or not</option>
          <option value="false">Personal, not sent yet</option>
          <option value="true">Sent</option>
        </Select>
      </div>
      <Card padded={false} className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataTable
          rows={list.rows}
          columns={columns}
          rowKey={(c) => c.id}
          loading={list.loading}
          error={list.error}
          onRetry={() => list.refetch()}
          hasMore={list.hasMore}
          onLoadMore={list.loadMore}
          loadingMore={list.loadingMore}
          empty={<EmptyState title={filtered ? 'No codes match' : 'No codes yet'} />}
        />
      </Card>
      {canEdit && <CodeDialog open={f.new === '1'} onClose={() => setF({ new: '' })} />}
      {canEdit && <BulkDialog open={bulkOpen} onClose={() => setBulkOpen(false)} />}
      {canEdit && <ExtendCodeDialog key={extending?.id ?? 0} code={extending} onClose={() => setExtending(null)} />}
      <EmailDialog
        open={!!emailing}
        onOpenChange={(v) => !v && setEmailing(null)}
        title={`Email code ${emailing?.code ?? ''}`}
        to={emailing?.customer_email ?? ''}
        note="The email has the code, what it gives and when it expires, and a link to stop offers by email. The code is marked as sent."
        onSend={() => mail.run({ id: emailing!.id, code: emailing!.code })}
      >
        {emailing && (
          <p className="text-[13px]">
            <code className="rounded-xs bg-muted px-2 py-1 font-semibold">{emailing.code}</code> <span className="text-ink-2">{rewardText(emailing.kind, emailing.value)}{emailing.customer_name ? ` · for ${emailing.customer_name}` : ''}</span>
          </p>
        )}
      </EmailDialog>
    </>
  );
}

export interface FormV {
  kind: CodeBase['kind'];
  value: number | null;
  minOrderCents: number | null;
  appliesTo: CodeBase['appliesTo'];
  categoryIds: number[];
  startsAt: string;
  expiresAt: string;
  maxUses: number | null;
  maxUsesPerPhone: number | null;
}
const EMPTY: FormV = { kind: 'percent', value: 10, minOrderCents: null, appliesTo: 'order', categoryIds: [], startsAt: '', expiresAt: '', maxUses: null, maxUsesPerPhone: 1 };

export function toBase(v: FormV): CodeBase | string {
  if (v.kind !== 'free_delivery' && (!v.value || v.value < 1)) return 'Enter the discount.';
  if (v.kind === 'percent' && v.value! > 100) return 'A percentage cannot be over 100.';
  // free delivery has nothing to take a share off, so the category choice (hidden for it) is ignored
  const byCategory = v.kind !== 'free_delivery' && v.appliesTo === 'categories';
  if (byCategory && !v.categoryIds.length) return 'Choose at least one category.';
  const startsAt = v.startsAt ? localInputToIso(v.startsAt) : null;
  const expiresAt = v.expiresAt ? localInputToIso(v.expiresAt) : null;
  if (startsAt && expiresAt && expiresAt <= startsAt) return 'The expiry must be after the start.';
  return { kind: v.kind, value: v.kind === 'free_delivery' ? 0 : v.value!, minOrderCents: v.minOrderCents, appliesTo: byCategory ? 'categories' : 'order', categoryIds: byCategory ? v.categoryIds : [], startsAt, expiresAt, maxUses: v.maxUses, maxUsesPerPhone: v.maxUsesPerPhone };
}

function CodeFields({ v, set }: { v: FormV; set: (p: Partial<FormV>) => void }) {
  const cats = useCategories();
  return (
    <div className="flex flex-col gap-4">
      <Field label="Discount">
        <Segmented
          ariaLabel="Discount type"
          value={v.kind}
          onChange={(kind) => set({ kind, value: kind === 'percent' ? 10 : kind === 'fixed' ? 500 : 0 })}
          options={[
            { value: 'percent', label: 'Percent' },
            { value: 'fixed', label: 'Amount' },
            { value: 'free_delivery', label: 'Free delivery' },
          ]}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {v.kind === 'percent' && (
          <Field label="Percent off">
            <NumberInput value={v.value} onChange={(value) => set({ value })} min={0} max={100} />
          </Field>
        )}
        {v.kind === 'fixed' && (
          <Field label="Amount off">
            <MoneyInput value={v.value} onChange={(value) => set({ value })} />
          </Field>
        )}
        <Field label="Minimum order" optional>
          <MoneyInput value={v.minOrderCents} onChange={(minOrderCents) => set({ minOrderCents })} />
        </Field>
      </div>
      {v.kind !== 'free_delivery' && (
        <Field label="Applies to">
          <Segmented
            ariaLabel="Applies to"
            value={v.appliesTo}
            onChange={(appliesTo) => set({ appliesTo })}
            options={[
              { value: 'order', label: 'Whole order' },
              { value: 'categories', label: 'Some categories' },
            ]}
          />
        </Field>
      )}
      {v.appliesTo === 'categories' && v.kind !== 'free_delivery' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {categoryOptions(cats.data).map((c) => (
            <Checkbox key={c.id} label={c.label} checked={v.categoryIds.includes(c.id)} onChange={(on) => set({ categoryIds: on ? [...v.categoryIds, c.id] : v.categoryIds.filter((x) => x !== c.id) })} />
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts" optional>
          <TextInput type="datetime-local" value={v.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
        </Field>
        <Field label="Expires" optional>
          <TextInput type="datetime-local" value={v.expiresAt} min={v.startsAt || undefined} onChange={(e) => set({ expiresAt: e.target.value })} />
        </Field>
        <Field label="Total uses" optional hint="Empty = unlimited">
          <NumberInput value={v.maxUses} onChange={(maxUses) => set({ maxUses: maxUses || null })} min={1} max={1000000} />
        </Field>
        <Field label="Uses per phone" optional hint="Empty = unlimited">
          <NumberInput value={v.maxUsesPerPhone} onChange={(n) => set({ maxUsesPerPhone: n || null })} min={1} max={1000} />
        </Field>
      </div>
    </div>
  );
}

function CodeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useAction(createCode);
  const [v, setV] = useState<FormV>(EMPTY);
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    onClose();
    setV(EMPTY);
    setCode('');
    setPhone('');
    setError(null);
  };
  async function save() {
    setError(null);
    const base = toBase(v);
    if (typeof base === 'string') return setError(base);
    const c = code.trim().toUpperCase();
    if (c && !/^[A-Z0-9-]{4,40}$/.test(c)) return setError('Use 4–40 letters, digits or dashes for the code.');
    let p: string | null = null;
    if (phone.trim()) {
      p = normalizePhone(phone);
      if (!p) return setError('That phone number does not look right.');
    }
    const r = await create.run({ ...base, code: c || undefined, phone: p }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) });
    if (r) close();
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="New promo code"
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button loading={create.pending} onClick={save}>
            Create code
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Code" optional hint="Leave empty to generate one" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={40} placeholder="WINTER10" className="[&_input]:font-mono [&_input]:uppercase" />
          <TextField label="Only for this phone" optional hint="Makes it a personal code" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="70 123 456" />
        </div>
        <CodeFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} />
      </div>
    </Dialog>
  );
}

function BulkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const bulk = useAction(bulkCodes);
  const [v, setV] = useState<FormV>({ ...EMPTY, maxUses: 1 });
  const [prefix, setPrefix] = useState('');
  const [count, setCount] = useState<number | null>(50);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ codes: string[]; csv: string } | null>(null);
  const close = () => {
    onClose();
    setResult(null);
    setError(null);
  };
  async function save() {
    setError(null);
    const base = toBase(v);
    if (typeof base === 'string') return setError(base);
    if (!/^[A-Z0-9]{2,12}$/.test(prefix)) return setError('Use 2–12 letters or digits for the prefix.');
    if (!count || count < 1 || count > 500) return setError('Create between 1 and 500 codes at a time.');
    const r = await bulk.run({ ...base, prefix, count });
    if (r) setResult(r);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Create many codes"
      description="Each code is different. Download them as a list to share."
      size="lg"
      footer={
        result ? (
          <>
            <Button variant="outline" onClick={close}>
              Done
            </Button>
            <Button icon={<Download className="size-4" />} onClick={() => download(`${prefix}-codes.csv`, result.csv)}>
              Download CSV
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button loading={bulk.pending} onClick={save}>
              Create {count ?? ''} codes
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-3">
          <InlineAlert tone="ok">{result.codes.length} codes created.</InlineAlert>
          <pre className="max-h-64 overflow-auto rounded-sm bg-muted p-3 text-[12px]">{result.codes.join('\n')}</pre>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Prefix" hint={`Codes look like ${prefix || 'EID'}-7KQ2MZ`} value={prefix} maxLength={12} onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="EID" />
            <Field label="How many" hint="Up to 500">
              <NumberInput value={count} onChange={setCount} min={1} max={500} />
            </Field>
          </div>
          <CodeFields v={v} set={(p) => setV((x) => ({ ...x, ...p }))} />
        </div>
      )}
    </Dialog>
  );
}
