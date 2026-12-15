import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '../data/api.ts';
import { cx } from '../lib/format.ts';
import { Button } from './button.tsx';

export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back && (
          <Link to={back.to} className="mb-1 inline-block text-[13px] text-ink-2 hover:text-ink hover:underline">
            ← {back.label}
          </Link>
        )}
        <h1 className="truncate font-serif text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ children, className, title, actions, padded = true }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode; padded?: boolean }) {
  return (
    <section className={cx('rounded-md border border-line bg-card', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={padded ? 'p-4 sm:p-5' : ''}>{children}</div>
    </section>
  );
}

type Tone = 'neutral' | 'dark' | 'info' | 'ok' | 'warn' | 'danger' | 'outline' | 'danger-outline';
const tones: Record<Tone, string> = {
  neutral: 'bg-muted text-ink-2',
  dark: 'bg-primary text-white',
  info: 'bg-info-soft text-info',
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-warn-soft text-warn',
  danger: 'bg-danger-soft text-danger',
  outline: 'border border-line-strong text-ink-2',
  'danger-outline': 'border border-danger text-danger',
};
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex h-6 items-center rounded-xs px-2 text-[12px] font-medium whitespace-nowrap transition-colors', tones[tone], className)}>{children}</span>;
}

export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  new: { label: 'New', tone: 'dark' },
  confirmed: { label: 'Confirmed', tone: 'info' },
  shipped: { label: 'Shipped', tone: 'neutral' },
  delivered: { label: 'Delivered', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'outline' },
  refused: { label: 'Refused', tone: 'danger-outline' },
  returned: { label: 'Returned', tone: 'danger-outline' },
};
export function StatusBadge({ status }: { status: string }) {
  const s = ORDER_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 text-ink-3">{icon ?? <Inbox className="size-8" strokeWidth={1.5} />}</div>
      <p className="font-medium">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[13px] text-ink-2">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center" role="alert">
      <AlertTriangle className="mb-3 size-8 text-danger" strokeWidth={1.5} />
      <p className="font-medium">This could not be loaded</p>
      <p className="mt-1 max-w-sm text-[13px] text-ink-2">{errorMessage(error)}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" icon={<RefreshCw className="size-4" />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-sm bg-muted', className)} aria-hidden />;
}

export function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <Skeleton className="mb-6 h-8 w-52" />
      <div className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, to }: { label: string; value: ReactNode; sub?: ReactNode; to?: string }) {
  const inner = (
    <>
      <p className="text-[12px] font-medium tracking-wide text-ink-2 uppercase">{label}</p>
      {/* smaller below sm and allowed to wrap: a long figure must not push the card past a 320 px screen */}
      <p className="mt-2 text-xl font-semibold tabular-nums break-words sm:text-2xl">{value}</p>
      {sub && <p className="mt-1 text-[12px] text-ink-3">{sub}</p>}
    </>
  );
  const cls = 'block min-w-0 rounded-md border border-line bg-card p-4';
  return to ? (
    <Link to={to} className={cx(cls, 'transition-colors hover:border-ink')}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function InlineAlert({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; action?: ReactNode }) {
  const t = { info: 'bg-info-soft text-info', warn: 'bg-warn-soft text-warn', danger: 'bg-danger-soft text-danger', ok: 'bg-ok-soft text-ok' }[tone];
  return (
    <div className={cx('flex flex-col gap-2 rounded-sm px-3 py-2.5 text-[13px] sm:flex-row sm:items-center sm:justify-between', t)} role={tone === 'danger' ? 'alert' : 'status'}>
      <div>{children}</div>
      {action}
    </div>
  );
}

/** Label/value list for detail pages */
export function DL({ items }: { items: Array<[ReactNode, ReactNode] | null | false> }) {
  return (
    <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-4 gap-y-2.5 text-sm">
      {items.filter(Boolean).map((it, i) => {
        const [k, v] = it as [ReactNode, ReactNode];
        return (
          <div key={i} className="contents">
            <dt className="text-ink-2">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Tabs that are links or buttons, horizontally scrollable on phones */
export function TabBar({ tabs, value, onChange }: { tabs: { value: string; label: ReactNode; count?: number }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="no-scrollbar -mx-4 mb-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="tablist">
      <div className="flex min-w-max gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.value}
            role="tab"
            type="button"
            aria-selected={t.value === value}
            onClick={() => onChange(t.value)}
            className={cx(
              '-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
              t.value === value ? 'border-primary text-ink' : 'border-transparent text-ink-2 hover:text-ink',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className={cx('rounded-xs px-1.5 text-[11px] tabular', t.value === value ? 'bg-primary text-white' : 'bg-muted text-ink-2')}>{t.count.toLocaleString('en-US')}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
