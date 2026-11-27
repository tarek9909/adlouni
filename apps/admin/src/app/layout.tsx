import { useQuery } from '@tanstack/react-query';
import { Dialog as RDialog } from 'radix-ui';
import { Bell, BellOff, KeyRound, LogOut, Menu as MenuIcon, Search, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigation } from 'react-router';
import { toast } from 'sonner';
import { can, useSignOut, useStaff } from '../auth/session.ts';
import { api } from '../data/api.ts';
import { qk } from '../data/keys.ts';
import { useDocumentVisible } from '../lib/hooks.ts';
import { cx, setTimeZone } from '../lib/format.ts';
import { IconButton } from '../ui/button.tsx';
import { Menu } from '../ui/overlay.tsx';
import { PageSkeleton } from '../ui/layout.tsx';
import { AREA_LINKS, GROUP_LABEL, type AreaLink } from './areas.ts';
import { CommandMenu } from './CommandMenu.tsx';
import { ChangePasswordDialog } from '../features/auth/ChangePasswordDialog.tsx';

const SOUND_KEY = 'adl:new-order-sound';

/** New-order count, polled every 30 s while the tab is visible (plan section 12). */
function useNewOrders(enabled: boolean) {
  const visible = useDocumentVisible();
  // On the orders page, its own per-status counts (polled every 30 s there) already include "new":
  // read the figure from that query instead of polling a second endpoint next to it.
  const onOrders = useLocation().pathname === '/orders';
  const q = useQuery({
    queryKey: qk.orders.newCount,
    queryFn: ({ signal }) =>
      api.get<{ count: number }>('/orders/count', {
        query: { status: 'new' },
        signal,
      }),
    enabled: enabled && !onOrders,
    staleTime: 25_000,
    refetchInterval: visible ? 30_000 : false,
    refetchOnWindowFocus: true,
  });
  const counts = useQuery({
    queryKey: qk.orders.counts,
    queryFn: ({ signal }) => api.get<Record<string, number>>('/orders/counts', { signal }),
    enabled: enabled && onOrders,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  const data = onOrders ? (counts.data ? { count: counts.data.new ?? 0 } : undefined) : q.data;
  const count = data?.count ?? 0;
  const prev = useRef<number | null>(null);
  const navigate = useNavigate();
  useEffect(() => {
    if (!data) return;
    if (prev.current !== null && count > prev.current) {
      const added = count - prev.current;
      toast(`${added === 1 ? 'A new order' : `${added} new orders`} came in`, {
        action: {
          label: 'View',
          onClick: () => navigate('/orders?status=new'),
        },
        duration: 8000,
      });
      if (localStorage.getItem(SOUND_KEY) === '1') beep();
    }
    prev.current = count;
  }, [data, count, navigate]);
  useEffect(() => {
    document.title = count > 0 ? `(${count}) Adlouni Stores · Dashboard` : 'Adlouni Stores · Dashboard';
  }, [count]);
  return count;
}

function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.35);
  } catch {
    /* audio blocked */
  }
}

function NavItems({ links, newCount, compact, onNavigate }: { links: AreaLink[]; newCount: number; compact?: boolean; onNavigate?: () => void }) {
  let lastGroup: string | null = null;
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {links.map((l) => {
        const heading = l.group !== lastGroup ? GROUP_LABEL[l.group] : null;
        lastGroup = l.group;
        const Icon = l.icon;
        return (
          <div key={l.to}>
            {heading && !compact && <p className="mt-4 mb-1 px-3 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">{heading}</p>}
            {heading && compact && <div className="mx-3 my-2 border-t border-line" />}
            <NavLink
              to={l.to}
              end={l.to === '/'}
              onClick={onNavigate}
              title={compact ? l.label : undefined}
              className={({ isActive }) =>
                cx(
                  'relative flex h-9 items-center gap-3 rounded-sm text-[13px] font-medium transition-colors',
                  compact ? 'justify-center px-0' : 'px-3',
                  isActive ? 'bg-primary text-white' : 'text-ink-2 hover:bg-muted hover:text-ink',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className="size-[18px] shrink-0" strokeWidth={1.75} />
                  {!compact && <span className="truncate">{l.label}</span>}
                  {l.to === '/orders' && newCount > 0 && (
                    <span
                      className={cx(
                        'rounded-full text-[11px] font-semibold tabular',
                        compact ? 'absolute top-0.5 right-1 min-w-4 px-1 leading-4' : 'ml-auto px-1.5 leading-5',
                        isActive ? 'bg-white text-black' : 'bg-primary text-white',
                      )}
                      aria-label={`${newCount} new orders`}
                    >
                      {newCount > 99 ? '99+' : newCount}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          </div>
        );
      })}
    </nav>
  );
}

/** The phone menu: each group's areas as tiles, three to a row. */
function NavGrid({ links, newCount, onNavigate }: { links: AreaLink[]; newCount: number; onNavigate: () => void }) {
  const groups = links.reduce<{ group: AreaLink['group']; items: AreaLink[] }[]>((acc, l) => {
    const last = acc[acc.length - 1];
    if (last && last.group === l.group) last.items.push(l);
    else acc.push({ group: l.group, items: [l] });
    return acc;
  }, []);
  return (
    <nav aria-label="Main">
      {groups.map((g) => (
        <section key={g.group}>
          {GROUP_LABEL[g.group] && <p className="mt-4 mb-2 text-[11px] font-semibold tracking-wider text-ink-3 uppercase">{GROUP_LABEL[g.group]}</p>}
          <div className={cx('grid grid-cols-3 gap-2', !GROUP_LABEL[g.group] && 'mt-4')}>
            {g.items.map((l) => {
              const Icon = l.icon;
              return (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.to === '/'}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cx(
                      'relative flex aspect-[4/3] flex-col items-center justify-center gap-1.5 rounded-sm border px-1 text-center text-[12px] font-medium transition-colors',
                      isActive ? 'border-primary bg-primary text-white' : 'border-line text-ink-2 hover:border-ink hover:text-ink',
                    )
                  }
                >
                  <Icon className="size-5 shrink-0" strokeWidth={1.75} />
                  <span className="leading-tight">{l.label}</span>
                  {l.to === '/orders' && newCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 rounded-full bg-danger px-1.5 text-[11px] leading-5 font-semibold text-white tabular" aria-label={`${newCount} new orders`}>
                      {newCount > 99 ? '99+' : newCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        </section>
      ))}
    </nav>
  );
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className={cx('flex h-14 items-center', compact ? 'justify-center' : 'px-3')}>
      <span className="font-serif text-xl font-semibold tracking-tight">{compact ? 'A' : 'Adlouni'}</span>
      {!compact && <span className="ml-2 rounded-xs bg-muted px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-ink-2 uppercase">Admin</span>}
    </div>
  );
}

export function AppLayout() {
  const me = useStaff();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const loc = useLocation();
  const navigation = useNavigation();
  const [drawer, setDrawer] = useState(false);
  const [cmd, setCmd] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) === '1');
  const links = AREA_LINKS.filter((l) => (l.to === '/' ? true : can(me, l.need, 'view')));
  const newCount = useNewOrders(can(me, 'orders'));

  useEffect(() => setDrawer(false), [loc.pathname]);
  // dates everywhere are shown in the store's time zone, whatever the device's zone is
  setTimeZone(me.store?.timeZone ?? 'Asia/Beirut');
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmd((v) => !v);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const accountMenu = (
    <Menu
      label="Account"
      trigger={
        <button type="button" className="flex items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-muted">
          {/* the name and role shown on wide screens are part of the button's name (voice control) */}
          <span className="sr-only">Account menu, </span>
          <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-primary text-[12px] font-semibold text-white">
            {me.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden text-left lg:block">
            <span className="block max-w-36 truncate text-[13px] font-medium">{me.name}</span>
            <span className="block text-[11px] text-ink-3 capitalize">{me.role}</span>
          </span>
        </button>
      }
      items={[
        {
          label: sound ? 'Turn off new-order sound' : 'Turn on new-order sound',
          icon: sound ? <BellOff className="size-4" /> : <Bell className="size-4" />,
          hidden: !can(me, 'orders'),
          onSelect: () => {
            const v = !sound;
            localStorage.setItem(SOUND_KEY, v ? '1' : '0');
            setSound(v);
            if (v) beep();
          },
        },
        {
          label: 'Change password',
          icon: <KeyRound className="size-4" />,
          onSelect: () => setChangingPassword(true),
        },
        {
          label: 'Sign out',
          icon: <LogOut className="size-4" />,
          onSelect: async () => {
            await signOut();
            navigate('/login', { replace: true });
          },
        },
      ]}
    />
  );

  return (
    <div className="flex min-h-full">
      {/* sidebar: full ≥1280, icons 768–1279 */}
      <aside className="no-print sticky top-0 hidden h-dvh w-16 shrink-0 flex-col border-r border-line bg-card md:flex xl:w-60">
        <div className="xl:hidden">
          <Brand compact />
        </div>
        <div className="hidden xl:block">
          <Brand />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <div className="xl:hidden">
            <NavItems links={links} newCount={newCount} compact />
          </div>
          <div className="hidden xl:block">
            <NavItems links={links} newCount={newCount} />
          </div>
        </div>
      </aside>

      {/* phone menu: a centred popup with the areas as a grid of tiles */}
      <RDialog.Root open={drawer} onOpenChange={setDrawer}>
        <RDialog.Portal>
          <RDialog.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/40 md:hidden" />
          <RDialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-24px)] max-w-md -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col rounded-md bg-card shadow-xl focus:outline-none md:hidden">
            <RDialog.Description className="sr-only">Areas of the dashboard</RDialog.Description>
            <div className="flex items-center justify-between border-b border-line py-1 pr-2 pl-5">
              <RDialog.Title className="sr-only">Menu</RDialog.Title>
              <span className="font-serif text-xl font-semibold tracking-tight" aria-hidden>
                Adlouni
              </span>
              <RDialog.Close asChild>
                <IconButton label="Close menu">
                  <X className="size-5" />
                </IconButton>
              </RDialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-5">
              <NavGrid links={links} newCount={newCount} onNavigate={() => setDrawer(false)} />
            </div>
          </RDialog.Content>
        </RDialog.Portal>
      </RDialog.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-surface/90 px-2 backdrop-blur sm:px-4">
          <IconButton label="Open menu" className="md:hidden" onClick={() => setDrawer(true)}>
            <MenuIcon className="size-5" />
            {newCount > 0 && <span className="absolute mt-[-18px] ml-[18px] size-2 rounded-full bg-danger" aria-hidden />}
          </IconButton>
          <span className="font-serif text-lg font-semibold md:hidden">Adlouni</span>
          <button
            type="button"
            onClick={() => setCmd(true)}
            className="ml-auto flex h-9 items-center gap-2 rounded-sm border border-line-strong bg-card px-3 text-[13px] text-ink-3 hover:border-ink sm:w-72 md:ml-0"
          >
            <Search className="size-4" aria-hidden />
            {/* the visible words are the button's name (voice control users say what they see); phones show only the icon */}
            <span className="sr-only sm:not-sr-only">Search or jump to…</span>
            <kbd className="ml-auto hidden rounded-xs border border-line px-1.5 text-[11px] sm:inline">Ctrl K</kbd>
          </button>
          <div className="md:ml-auto">{accountMenu}</div>
        </header>
        <div className={cx('h-0.5 bg-primary transition-opacity', navigation.state === 'loading' ? 'animate-pulse opacity-100' : 'opacity-0')} aria-hidden />
        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-4 pt-5 pb-24 sm:px-6 lg:px-8">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      {/* right-hand panel slot reserved for the assistant (plan section 13): renders nothing while flags.assistant is off */}
      {me.flags.assistant && <div id="panel-slot" />}
      <CommandMenu open={cmd} onOpenChange={setCmd} links={links} />
      <ChangePasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
    </div>
  );
}
