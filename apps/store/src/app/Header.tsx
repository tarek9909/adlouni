import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { cartCount, useCart } from '../data/cart.ts';
import type { StoreConfig } from '../data/types.ts';
import { prefetchProduct, useConfig, useSearch } from '../data/queries.ts';
import { cx } from '../lib/format.ts';
import { Container, Icon, Photo, Price } from '../ui/kit.tsx';
import { panels } from './ui-state.ts';

function SearchBox({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  const s = useSearch(q, 6);
  const items = q.length >= 2 ? (s.data ?? []) : [];
  const go = (path: string) => {
    setOpen(false);
    setText('');
    onDone?.();
    navigate(path);
  };
  return (
    <form
      role="search"
      className="relative w-full"
      onSubmit={(e) => {
        e.preventDefault();
        if (active >= 0 && items[active]) go(`/products/${items[active]!.slug}`);
        else if (text.trim().length >= 2) go(`/search?q=${encodeURIComponent(text.trim())}`);
      }}
    >
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-ink-2" />
      <input
        type="search"
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, items.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, -1));
          } else if (e.key === 'Escape') {
            // first Escape closes the suggestions, the next one closes the search bar
            // (the browser's own Escape would clear the text and reopen the list)
            e.preventDefault();
            if (open && items.length) setOpen(false);
            else onDone?.();
          }
        }}
        placeholder="Search"
        aria-label="Search products"
        role="combobox"
        aria-expanded={open && items.length > 0}
        aria-controls="search-suggestions"
        className="h-11 w-full rounded-[2px] border border-line bg-soft pr-3 pl-10 outline-none placeholder:text-ink-3 focus:border-ink focus:bg-paper [&::-webkit-search-cancel-button]:hidden"
      />
      {open && items.length > 0 && (
        <ul id="search-suggestions" role="listbox" className="absolute inset-x-0 top-full z-40 mt-1 animate-fade overflow-hidden border border-line bg-paper shadow-xl">
          {items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => {
                  setActive(i);
                  prefetchProduct(qc, p.slug);
                }}
                onClick={() => go(`/products/${p.slug}`)}
                className={cx('flex w-full items-center gap-3 px-3 py-2 text-left', i === active && 'bg-soft')}
              >
                <Photo img={p.image} alt="" sizes="48px" className="w-10 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm">{p.title}</span>
                <Price cents={p.priceCents} was={p.originalPriceCents} className="text-[13px]" />
              </button>
            </li>
          ))}
          <li>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => go(`/search?q=${encodeURIComponent(text.trim())}`)} className="w-full border-t border-line px-3 py-2.5 text-left text-[13px] font-medium hover:bg-soft">
              See all results for “{text.trim()}”
            </button>
          </li>
        </ul>
      )}
    </form>
  );
}

const navLink = 'text-[13px] font-medium tracking-wider uppercase underline-offset-8 hover:underline';

/** Desktop "Shop" mega-menu: every visible category with its sub-categories, and up to two category photos. */
function ShopMenu({ cats }: { cats: StoreConfig['categories'] }) {
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (v: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(v), v ? 80 : 160);
  };
  useEffect(() => setOpen(false), [loc.pathname, loc.search]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('keydown', key);
    addEventListener('mousedown', down);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('mousedown', down);
    };
  }, [open]);
  const top = cats.filter((c) => !c.parent_id);
  const pics = top.filter((c) => c.image).slice(0, 2);
  return (
    <div
      ref={box}
      className="flex h-full items-center"
      onPointerEnter={(e) => e.pointerType === 'mouse' && later(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && later(false)}
      onBlur={(e) => !box.current?.contains(e.relatedTarget as Node | null) && setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="shop-menu"
        onClick={() => {
          clearTimeout(timer.current);
          setOpen((v) => !v);
        }}
        className={cx(navLink, 'flex items-center gap-1', (open || loc.pathname.startsWith('/c/')) && 'underline')}
      >
        Shop
        <Icon name="chevron-down" className={cx('size-3.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div id="shop-menu" className="absolute inset-x-0 top-full animate-fade border-b border-line bg-paper shadow-[0_12px_24px_-12px_rgb(0_0_0/0.15)]">
          <Container className="flex gap-12 py-8">
            <ul className="grid flex-1 grid-cols-3 content-start gap-x-10 gap-y-7">
              {top.map((c) => (
                <li key={c.id}>
                  <Link to={`/c/${c.slug}`} className="font-display text-lg underline-offset-4 hover:underline">
                    {c.name}
                  </Link>
                  <ul className="mt-2 space-y-1.5">
                    {cats
                      .filter((s) => s.parent_id === c.id)
                      .map((s) => (
                        <li key={s.id}>
                          <Link to={`/c/${s.slug}`} className="text-[14px] text-ink-2 underline-offset-4 hover:text-ink hover:underline">
                            {s.name}
                          </Link>
                        </li>
                      ))}
                  </ul>
                </li>
              ))}
              <li>
                <Link to="/shop" className="text-[13px] font-medium tracking-wider uppercase underline underline-offset-8">
                  Shop all
                </Link>
              </li>
            </ul>
            {pics.length > 0 && (
              <div className="flex gap-4">
                {pics.map((c) => (
                  <Link key={c.id} to={`/c/${c.slug}`} className="group block w-[180px] xl:w-[210px]">
                    <Photo img={c.image} alt="" sizes="210px" className="transition-opacity group-hover:opacity-90" />
                    <span className="mt-2 block text-[13px] font-medium tracking-wider uppercase">{c.name}</span>
                  </Link>
                ))}
              </div>
            )}
          </Container>
        </div>
      )}
    </div>
  );
}

export function Header() {
  const cfg = useConfig();
  const lines = useCart();
  const count = cartCount(lines);
  const loc = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [bump, setBump] = useState(false);
  const prev = useRef(count);
  useEffect(() => {
    if (count > prev.current) {
      setBump(true);
      const t = setTimeout(() => setBump(false), 400);
      prev.current = count;
      return () => clearTimeout(t);
    }
    prev.current = count;
  }, [count]);
  useEffect(() => setSearchOpen(false), [loc.pathname, loc.search]);
  // Sale shows while an item promotion runs (and while the config is still loading)
  const saleOn = cfg.data?.saleOn !== false;

  return (
    <>
      {/* the top bar scrolls away; only the main bar stays (64 px phone, 72 px laptop) */}
      {/* its height is kept while the config loads (it has text by default), so the page does not jump down when it arrives */}
      {(cfg.isPending || cfg.data?.topBarText) && (
        <div className="bg-ink px-4 py-2 text-center text-[12px] tracking-wide text-cream sm:text-[13px]" aria-hidden={cfg.data ? undefined : true}>
          {cfg.data?.topBarText ?? ' '}
        </div>
      )}
    <header className="sticky top-0 z-40 bg-paper/95 backdrop-blur supports-[backdrop-filter]:bg-paper/85">
      <div className="border-b border-line">
        <Container className="flex h-16 items-center gap-3 lg:h-[72px] lg:gap-8">
          <button type="button" className="-ml-2 flex size-11 items-center justify-center lg:hidden" aria-label="Open menu" onClick={() => panels.set('menu')}>
            <Icon name="menu" />
          </button>
          {/* brand lockup: the serif wordmark, a thin gold line, then SAIDA · 1977 (docs/brand-identity.html) */}
          <Link to="/" className="flex flex-col items-center leading-none" aria-label={`${cfg.data?.store.name ?? 'Adlouni Stores'} home`}>
            <span className="font-display text-[16px] font-bold tracking-[0.06em] whitespace-nowrap uppercase sm:text-[22px] sm:tracking-[0.12em] lg:text-[26px] lg:tracking-[0.16em]">{cfg.data?.store.name ?? 'Adlouni Stores'}</span>
            <span className="mt-1 w-full border-t border-gold pt-1 text-center text-[8px] tracking-[0.28em] sm:text-[9px] sm:tracking-[0.32em] text-ink-2 uppercase lg:text-[10px]" aria-hidden>
              Saida · 1977
            </span>
          </Link>
          <nav className="hidden items-center gap-7 self-stretch lg:flex" aria-label="Main">
            <NavLink to="/" end className={({ isActive }) => cx(navLink, isActive && 'underline')}>
              Home
            </NavLink>
            <NavLink to="/shop" end className={({ isActive }) => cx(navLink, isActive && 'underline')}>
              New in
            </NavLink>
            <ShopMenu cats={cfg.data?.categories ?? []} />
            {saleOn && (
              <NavLink to="/sale" className={({ isActive }) => cx(navLink, 'text-accent', isActive && 'underline')}>
                Sale
              </NavLink>
            )}
          </nav>
          <button
            type="button"
            className="ml-auto flex size-11 items-center justify-center"
            aria-label={searchOpen ? 'Close search' : 'Search'}
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen((v) => !v)}
          >
            <Icon name={searchOpen ? 'close' : 'search'} />
          </button>
          <button type="button" onClick={() => panels.set('cart')} className="relative -mr-2 flex size-11 items-center justify-center" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
            <Icon name="bag" className="size-6" />
            {count > 0 && (
              <span className={cx('absolute top-1 right-0.5 flex min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[11px] leading-5 font-semibold text-cream tabular transition-transform', bump && 'scale-125')}>
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        </Container>
        {searchOpen && (
          <Container className="animate-fade pb-3 lg:pb-4">
            <div className="mx-auto max-w-2xl">
              <SearchBox autoFocus onDone={() => setSearchOpen(false)} />
            </div>
          </Container>
        )}
      </div>
    </header>
    </>
  );
}
