import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { addDays, dateTime, localInputToIso, cx } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Select } from '../../ui/fields.tsx';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '../../ui/layout.tsx';

interface Entry {
  id: number;
  actor_type: 'staff' | 'assistant' | 'system' | 'customer';
  actor_staff_id: number | null;
  actor_name: string | null;
  entity: string;
  entity_id: number | null;
  action: string;
  before_json: unknown;
  after_json: unknown;
  request_id: string | null;
  created_at: string;
}

const ENTITIES: Record<string, string> = {
  order: 'Orders',
  product: 'Products',
  category: 'Categories',
  size_set: 'Size sets',
  size_chart: 'Size charts',
  promotion: 'Promotions',
  promo_code: 'Promo codes',
  loyalty_rule: 'Loyalty rules',
  campaign: 'Campaigns',
  customer: 'Customers',
  delivery_area: 'Delivery areas',
  home_slide: 'Home slides',
  page: 'Info pages',
  settings: 'Settings',
  staff: 'Staff',
};
const LINK: Record<string, (id: number) => string> = {
  order: (id) => `/orders/${id}`,
  product: (id) => `/products/${id}`,
  promotion: (id) => `/promotions/${id}`,
  customer: (id) => `/customers/${id}`,
};
const ACTOR: Record<string, string> = {
  system: 'System',
  customer: 'Customer',
  assistant: 'Assistant',
};

const describe = (e: Entry) => {
  const a = e.action
    .replace(/^status_/, 'moved to ')
    .replace(/^bulk_/, 'bulk ')
    .replace(/_/g, ' ');
  return `${a}`;
};

export default function ActivityPage() {
  const [f, setF] = useUrlState({ entity: '', actor: '', days: '7' });
  const staff = useQuery({
    queryKey: qk.staff.all,
    queryFn: ({ signal }) => api.get<{ items: { id: number; name: string }[] }>('/staff', { signal }).then((r) => r.items),
    staleTime: 5 * 60_000,
  });
  const query = useMemo(() => {
    const from = f.days ? localInputToIso(`${addDays(new Date().toISOString().slice(0, 10), -Number(f.days))}T00:00`) : undefined;
    return {
      entity: f.entity || undefined,
      actor: f.actor || undefined,
      from: from ?? undefined,
      limit: 50,
    };
  }, [f.entity, f.actor, f.days]);
  const list = useCursorList<Entry>(qk.activity(query), '/activity', query, {
    staleTime: 30_000,
  });

  return (
    <>
      <PageHeader title="Activity log" description="Every change, who made it and when. Tap a row to see before and after." />
      <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:flex">
        <Select aria-label="Area" className="lg:w-48" value={f.entity} onChange={(e) => setF({ entity: e.target.value })}>
          <option value="">Everything</option>
          {Object.entries(ENTITIES).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
        <Select aria-label="Person" className="lg:w-48" value={f.actor} onChange={(e) => setF({ actor: e.target.value })}>
          <option value="">Anyone</option>
          {staff.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Period" className="lg:w-44" value={f.days} onChange={(e) => setF({ days: e.target.value })}>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="">All time</option>
        </Select>
      </div>
      <Card padded={false} className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        {list.error && !list.rows ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.rows ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : !list.rows.length ? (
          <EmptyState title="Nothing in this period" />
        ) : (
          <ul className="divide-y divide-line">
            {list.rows.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </ul>
        )}
        {list.hasMore && (
          <div className="flex justify-center border-t border-line p-3">
            <Button size="sm" variant="outline" loading={list.loadingMore} onClick={list.loadMore}>
              Load more
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

function Row({ e }: { e: Entry }) {
  const [open, setOpen] = useState(false);
  const has = e.before_json != null || e.after_json != null;
  const link = e.entity_id && LINK[e.entity] ? LINK[e.entity]!(e.entity_id) : null;
  return (
    <li>
      {/* the row toggles the details; "Open" sits beside it, never inside the button */}
      <div className="flex items-start gap-3 px-4 hover:bg-surface sm:px-5">
        <button type="button" className="flex min-w-0 flex-1 items-start gap-3 py-3 text-left disabled:cursor-default" onClick={() => setOpen((o) => !o)} disabled={!has} aria-expanded={open}>
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              <span className="font-medium">{e.actor_name ?? ACTOR[e.actor_type] ?? 'Someone'}</span> <span className="text-ink-2">{describe(e)}</span>{' '}
              <span className="font-medium">
                {ENTITIES[e.entity]?.replace(/s$/, '').toLowerCase() ?? e.entity}
                {e.entity_id ? ` #${e.entity_id}` : ''}
              </span>
            </p>
            <p className="text-[12px] text-ink-3">{dateTime(e.created_at)}</p>
          </div>
          {has && <ChevronDown className={cx('mt-0.5 size-4 text-ink-3 transition-transform', open && 'rotate-180')} />}
        </button>
        {link && (
          <Link to={link} className="py-3 text-[13px] text-ink-2 underline">
            Open
          </Link>
        )}
      </div>
      {open && has && (
        <div className="grid gap-2 px-4 pb-4 sm:grid-cols-2 sm:px-5">
          <Json label="Before" value={e.before_json} />
          <Json label="After" value={e.after_json} />
        </div>
      )}
    </li>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">{label}</p>
      <pre className="max-h-64 overflow-auto rounded-sm bg-muted p-2 text-[12px] whitespace-pre-wrap break-words">{value == null ? '—' : JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}
