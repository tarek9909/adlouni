import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useUnsavedGuard } from '../../lib/hooks.ts';
import { money, setTimeZone } from '../../lib/format.ts';
import { Plus, Trash2 } from 'lucide-react';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, MoneyInput, NumberInput, Switch, TextArea, TextField, TextInput } from '../../ui/fields.tsx';
import { Card, ErrorState, InlineAlert, PageHeader, PageSkeleton } from '../../ui/layout.tsx';
import { useStaff } from '../../auth/session.ts';
import { AssistantCard } from './AssistantCard.tsx';
import { EmailCard } from './EmailCard.tsx';
import { checkSettings, describeIssues, type Branch, type Settings } from './validate.ts';


const saveSettings = defineAction({
  id: 'settings.save',
  area: 'owner',
  level: 'edit',
  describe: (i: Partial<Settings>) => `Update settings: ${Object.keys(i).join(', ')}`,
  run: (i: Partial<Settings>) => api.patch<Settings>('/settings', i),
  invalidates: () => [qk.settings, ['store-config'], ['auth', 'me']],
  success: () => 'Settings saved',
});

const TEMPLATES: {
  key: keyof Settings['templates'];
  label: string;
  vars: string[];
  sample: Record<string, string>;
}[] = [
  {
    key: 'confirmOrder',
    label: 'Order confirmation',
    vars: ['name', 'order', 'total', 'address'],
    sample: {
      name: 'Lea',
      order: 'ADL-1042',
      total: '$44.00',
      address: 'Hamra, Bliss St, bldg 4',
    },
  },
  {
    key: 'shipped',
    label: 'Order shipped',
    vars: ['name', 'order', 'total', 'address'],
    sample: {
      name: 'Lea',
      order: 'ADL-1042',
      total: '$44.00',
      address: 'Hamra, Bliss St, bldg 4',
    },
  },
  {
    key: 'loyaltyCode',
    label: 'Loyalty code',
    vars: ['name', 'code', 'discount', 'expiry'],
    sample: {
      name: 'Lea',
      code: 'THANKS-7KQ2MZ',
      discount: '10%',
      expiry: '2026-12-26',
    },
  },
  {
    key: 'campaignCode',
    label: 'Campaign code',
    vars: ['name', 'code', 'discount', 'expiry'],
    sample: {
      name: 'Lea',
      code: 'GIFT-H3NPXA',
      discount: '15%',
      expiry: '2026-12-31',
    },
  },
];
const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
const ZONES = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Asia/Beirut'];
  }
})();

/** Owner only. Store details, thresholds and the WhatsApp message templates. */
export default function SettingsPage() {
  const q = useQuery({
    queryKey: qk.settings,
    queryFn: ({ signal }) => api.get<Settings>('/settings', { signal }),
    staleTime: 10 * 60_000,
  });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <Form initial={q.data} />;
}

function Form({ initial }: { initial: Settings }) {
  const qc = useQueryClient();
  const save = useAction(saveSettings);
  const [v, setV] = useState<Settings>(initial);
  const [base, setBase] = useState<Settings>(initial);
  const [error, setError] = useState<string | null>(null);
  // the switch says whether free delivery exists; the amount can be empty while typing
  const [freeOn, setFreeOn] = useState(initial.freeDeliveryThresholdCents !== null);
  const [freeError, setFreeError] = useState<string | null>(null);
  const dirty = useMemo(() => JSON.stringify(v) !== JSON.stringify(base), [v, base]);
  const guard = useUnsavedGuard(dirty);
  const me = useStaff();
  useEffect(() => setTimeZone(base.store.timeZone), [base.store.timeZone]);
  // /settings#email and /settings#assistant: scroll to the card once the page has loaded
  const loc = useLocation();
  useEffect(() => {
    if (loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loc.hash]);
  const setStore = (p: Partial<Settings['store']>) => setV((x) => ({ ...x, store: { ...x.store, ...p } }));

  async function submit() {
    setError(null);
    setFreeError(null);
    const problem = checkSettings(v, freeOn);
    if (problem) {
      if (problem.startsWith('Free delivery from')) setFreeError('Enter an amount or turn free delivery off');
      return setError(problem);
    }
    // only send what changed; nested objects go whole (the API replaces them)
    const patch: Partial<Settings> = {};
    for (const k of Object.keys(v) as (keyof Settings)[]) if (JSON.stringify(v[k]) !== JSON.stringify(base[k])) (patch as Record<string, unknown>)[k] = v[k];
    const r = await save.run(patch, {
      onFieldErrors: (i) => setError(describeIssues(i)),
    });
    if (r) {
      qc.setQueryData(qk.settings, r);
      setV(r);
      setBase(r);
      setFreeOn(r.freeDeliveryThresholdCents !== null);
    }
  }

  return (
    <div className="pb-20">
      {guard.dialog}
      <PageHeader title="Settings" description="Only owners see this page." />
      {error && (
        <div className="mb-4">
          <InlineAlert tone="danger">{error}</InlineAlert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Store">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Store name" value={v.store.name} maxLength={80} onChange={(e) => setStore({ name: e.target.value })} />
            <TextField
              label="WhatsApp number"
              value={v.store.whatsappNumber}
              maxLength={20}
              inputMode="tel"
              onChange={(e) => setStore({ whatsappNumber: e.target.value })}
              placeholder="+96170123456"
              hint="Customers message you here from the store"
            />
            <TextField
              label="Phone number"
              optional
              value={v.store.phone ?? ''}
              maxLength={30}
              inputMode="tel"
              onChange={(e) => setStore({ phone: e.target.value })}
              placeholder="+961 7 123 456"
              hint="Shown in the store footer under Talk to us"
            />
            <TextField label="Contact email" optional type="email" value={v.store.contactEmail} maxLength={190} onChange={(e) => setStore({ contactEmail: e.target.value })} />
            <TextField
              label="Country code for phones"
              value={v.store.defaultCountryCode}
              maxLength={4}
              inputMode="numeric"
              onChange={(e) =>
                setStore({
                  defaultCountryCode: e.target.value.replace(/\D/g, ''),
                })
              }
              hint="Local numbers like 70 123 456 get this code"
            />
            <Field label="Time zone" hint="Used for reports and promotion times">
              <TextInput list="zones" value={v.store.timeZone} onChange={(e) => setStore({ timeZone: e.target.value })} />
              <datalist id="zones">
                {ZONES.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </Field>
            <Field label="Currency" hint="Prices are in US dollars">
              <TextInput className="bg-muted text-ink-3" value="USD" disabled />
            </Field>
          </div>
        </Card>
        <Card title="Store rules">
          <div className="flex flex-col gap-4">
            <TextField
              label="Top bar text"
              hint="The first message in the running band at the top of every store page"
              value={v.topBarText}
              maxLength={160}
              onChange={(e) => setV((x) => ({ ...x, topBarText: e.target.value }))}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Low stock at" hint={'Shows “only N left” and the low-stock list'}>
                <NumberInput value={v.lowStockThreshold} onChange={(n) => setV((x) => ({ ...x, lowStockThreshold: n ?? 0 }))} min={0} max={1000} />
              </Field>
              <Field label="Suggest blocking after" hint="Refused deliveries">
                <NumberInput value={v.refusalLimit} onChange={(n) => setV((x) => ({ ...x, refusalLimit: n ?? 1 }))} min={1} max={20} />
              </Field>
            </div>
            <Switch
              checked={freeOn}
              onChange={(on) => {
                setFreeOn(on);
                setFreeError(null);
                // off means no threshold at all (null); on starts from the last amount, or $100
                setV((x) => ({ ...x, freeDeliveryThresholdCents: on ? (x.freeDeliveryThresholdCents ?? 10000) : null }));
              }}
              label="Free delivery from an amount"
              description={freeOn ? (v.freeDeliveryThresholdCents ? `Orders of ${money(v.freeDeliveryThresholdCents)} or more ship free` : 'Enter the amount below') : 'Off: every area charges its fee'}
            />
            {freeOn && (
              <Field label="Free delivery from" error={freeError}>
                <MoneyInput
                  value={v.freeDeliveryThresholdCents}
                  invalid={!!freeError}
                  onChange={(c) => {
                    setFreeError(null);
                    setV((x) => ({ ...x, freeDeliveryThresholdCents: c }));
                  }}
                />
              </Field>
            )}
            <TextField label="Email me new orders and low stock at" optional type="email" value={v.ownerNotifyEmail} maxLength={190} onChange={(e) => setV((x) => ({ ...x, ownerNotifyEmail: e.target.value }))} />
          </div>
        </Card>
        <Card
          title="Branches"
          className="lg:col-span-2"
          actions={
            (v.branches ?? []).length < 10 && (
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setV((x) => ({ ...x, branches: [...(x.branches ?? []), { name: '', address: '', hours: '', mapUrl: '' }] }))}>
                Add branch
              </Button>
            )
          }
        >
          <p className="mb-4 text-[13px] text-ink-2">Shown on the store’s About us page (“Visit us”), the Contact page and the footer. Leave empty to hide them.</p>
          {(v.branches ?? []).length === 0 ? (
            <p className="text-[13px] text-ink-3">No branches yet.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {v.branches.map((b, i) => {
                const setB = (p: Partial<Branch>) => setV((x) => ({ ...x, branches: x.branches.map((y, k) => (k === i ? { ...y, ...p } : y)) }));
                return (
                  <li key={i} className="grid gap-3 rounded-sm border border-line p-3 sm:grid-cols-[1fr_1.4fr_1fr_1.2fr_auto] sm:items-end">
                    <TextField label="Name" value={b.name} maxLength={80} placeholder="Saida, main shop" onChange={(e) => setB({ name: e.target.value })} />
                    <TextField label="Address" value={b.address} maxLength={200} placeholder="Riad El Solh Street, Saida" onChange={(e) => setB({ address: e.target.value })} />
                    <TextField label="Opening hours" optional value={b.hours} maxLength={120} placeholder="Mon–Sat, 9:00–21:00" onChange={(e) => setB({ hours: e.target.value })} />
                    <TextField label="Map link" optional value={b.mapUrl} maxLength={400} placeholder="https://maps.google.com/…" onChange={(e) => setB({ mapUrl: e.target.value })} />
                    <IconButton label={`Remove ${b.name || `branch ${i + 1}`}`} onClick={() => setV((x) => ({ ...x, branches: x.branches.filter((_, k) => k !== i) }))}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <div className="lg:col-span-2">
          <EmailCard ownerEmail={me.email} />
        </div>
        <div className="lg:col-span-2">
          <AssistantCard />
        </div>
        <Card title={<span id="messages">Message wording (WhatsApp and email)</span>} className="lg:col-span-2">
          <div className="grid gap-6 lg:grid-cols-2">
            {TEMPLATES.map((t) => (
              <div key={t.key} className="flex flex-col gap-2">
                <Field label={t.label} hint={`Placeholders: ${t.vars.map((x) => `{${x}}`).join(' ')}`}>
                  <TextArea
                    rows={3}
                    maxLength={1000}
                    value={v.templates[t.key]}
                    onChange={(e) =>
                      setV((x) => ({
                        ...x,
                        templates: { ...x.templates, [t.key]: e.target.value },
                      }))
                    }
                  />
                </Field>
                <p className="rounded-sm bg-ok-soft/60 px-3 py-2 text-[13px] whitespace-pre-line">{fill(v.templates[t.key], t.sample)}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
      {dirty && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 animate-pop-in border-t border-line bg-card/95 backdrop-blur md:left-16 xl:left-60">
          <div className="mx-auto flex max-w-[1400px] items-center justify-end gap-2 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
            <Button
              variant="outline"
              onClick={() => {
                setV(base);
                setFreeOn(base.freeDeliveryThresholdCents !== null);
                setError(null);
                setFreeError(null);
              }}
            >
              Discard
            </Button>
            <Button loading={save.pending} onClick={submit}>
              Save settings
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
