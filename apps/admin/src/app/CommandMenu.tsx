import { Dialog as RDialog } from 'radix-ui';
import { ArrowRight, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { can, useStaff } from '../auth/session.ts';
import { cx } from '../lib/format.ts';
import type { AreaLink } from './areas.ts';

interface Item {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  go: string;
}

/** Ctrl+K: jump to any area, start common tasks, or search orders, products and customers. */
export function CommandMenu({ open, onOpenChange, links }: { open: boolean; onOpenChange: (v: boolean) => void; links: AreaLink[] }) {
  const me = useStaff();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);

  const items = useMemo<Item[]>(() => {
    const t = q.trim();
    const lower = t.toLowerCase();
    const out: Item[] = [];
    const searches: Item[] = [];
    if (t) {
      if (can(me, 'orders')) searches.push({ id: 'so', label: `Search orders for “${t}”`, icon: <Search className="size-4" />, go: `/orders?q=${encodeURIComponent(t)}` });
      if (can(me, 'products')) searches.push({ id: 'sp', label: `Search products for “${t}”`, icon: <Search className="size-4" />, go: `/products?q=${encodeURIComponent(t)}` });
      if (can(me, 'customers')) searches.push({ id: 'sc', label: `Search customers for “${t}”`, icon: <Search className="size-4" />, go: `/customers?q=${encodeURIComponent(t)}` });
    }
    const tasks: (Item & { ok: boolean })[] = [
      { id: 'np', label: 'New product', icon: <Plus className="size-4" />, go: '/products/new', ok: can(me, 'products', 'edit') },
      { id: 'npr', label: 'New promotion', icon: <Plus className="size-4" />, go: '/promotions/new', ok: can(me, 'promotions', 'edit') },
      { id: 'nc', label: 'New promo code', icon: <Plus className="size-4" />, go: '/codes?new=1', ok: can(me, 'codes_loyalty', 'edit') },
      { id: 'nw', label: 'Orders waiting for confirmation', icon: <ArrowRight className="size-4" />, go: '/orders?status=new', ok: can(me, 'orders') },
    ];
    for (const x of tasks) if (x.ok && (!lower || x.label.toLowerCase().includes(lower))) out.push(x);
    for (const l of links) {
      if (!lower || l.label.toLowerCase().includes(lower)) {
        const Icon = l.icon;
        out.push({ id: l.to, label: l.label, hint: 'Go to', icon: <Icon className="size-4" />, go: l.to });
      }
    }
    // pages and tasks whose name matches come first, then 'search for…' options
    return [...out, ...searches];
  }, [q, links, me]);

  // arrow keys move the highlight; keep it on screen inside the scrolling list
  const activeId = items[active] ? `cmd-${items[active]!.id}` : null;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const choose = (it: Item | undefined) => {
    if (!it) return;
    onOpenChange(false);
    setQ('');
    navigate(it.go);
  };

  return (
    <RDialog.Root
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) setQ('');
        setActive(0);
      }}
    >
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/40" />
        <RDialog.Content className="fixed top-[10dvh] left-1/2 z-50 w-[calc(100%-24px)] max-w-lg -translate-x-1/2 animate-pop-in overflow-hidden rounded-md bg-card shadow-2xl focus:outline-none">
          <RDialog.Title className="sr-only">Search and jump</RDialog.Title>
          <RDialog.Description className="sr-only">Type to search, use the arrow keys and Enter to choose.</RDialog.Description>
          <div className="flex items-center gap-2 border-b border-line px-4">
            <Search className="size-4 text-ink-3" />
            <input
              autoFocus
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-ink-3"
              placeholder="Search orders, products, customers or jump to…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, items.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  choose(items[active]);
                }
              }}
              role="combobox"
              aria-expanded="true"
              aria-controls="cmd-list"
              aria-activedescendant={items[active] ? `cmd-${items[active]!.id}` : undefined}
            />
          </div>
          <ul id="cmd-list" role="listbox" className="max-h-[60dvh] overflow-y-auto p-1.5">
            {items.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-ink-3">No matches</li>}
            {items.map((it, i) => (
              <li
                key={it.id}
                id={`cmd-${it.id}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(it)}
                className={cx('flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2.5 text-sm', i === active && 'bg-muted')}
              >
                <span className="text-ink-2">{it.icon}</span>
                <span className="flex-1 truncate">{it.label}</span>
                {it.hint && <span className="text-[12px] text-ink-3">{it.hint}</span>}
              </li>
            ))}
          </ul>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
