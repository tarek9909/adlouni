import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { cartCount, useCart } from '../data/cart.ts';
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
          } else if (e.key === 'Escape') setOpen(false);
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

export function Header() {
  const cfg = useConfig();
  const lines = useCart();
  const count = cartCount(lines);
  const loc = useLocation();
  const [mobileSearch, setMobileSearch] = useState(false);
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
  useEffect(() => setMobileSearch(false), [loc.pathname, loc.search]);
  const top = (cfg.data?.categories ?? []).filter((c) => !c.parent_id).slice(0, 6);

  return (
    <>
      {/* the top bar scrolls away; only the main bar stays (64 px phone, 72 px laptop) */}
      {/* its height is kept while the config loads (it has text by default), so the page does not jump down when it arrives */}
      {(cfg.isPending || cfg.data?.topBarText) && (
        <div className="bg-ink px-4 py-2 text-center text-[12px] tracking-wide text-white sm:text-[13px]" aria-hidden={cfg.data ? undefined : true}>
          {cfg.data?.topBarText ?? ' '}
        </div>
      )}
    <header className="sticky top-0 z-40 bg-paper/95 backdrop-blur supports-[backdrop-filter]:bg-paper/85">
      <div className="border-b border-line">
        <Container className="flex h-16 items-center gap-3 lg:h-[72px] lg:gap-8">
          <button type="button" className="-ml-2 flex size-11 items-center justify-center lg:hidden" aria-label="Open menu" onClick={() => panels.set('menu')}>
            <Icon name="menu" />
          </button>
          <Link to="/" className="font-display text-[22px] font-medium tracking-[0.18em] uppercase lg:text-[26px]" aria-label={`${cfg.data?.store.name ?? 'Adlouni'} home`}>
            {cfg.data?.store.name ?? 'Adlouni'}
          </Link>
          <nav className="hidden items-center gap-6 lg:flex" aria-label="Categories">
            <NavLink to="/shop" end className={({ isActive }) => cx('text-[13px] font-medium tracking-wider uppercase hover:underline underline-offset-8', isActive && 'underline')}>
              New in
            </NavLink>
            {top.map((c) => (
              <NavLink key={c.id} to={`/c/${c.slug}`} className={({ isActive }) => cx('text-[13px] font-medium tracking-wider uppercase hover:underline underline-offset-8', isActive && 'underline')}>
                {c.name}
              </NavLink>
            ))}
            <NavLink to="/sale" className={({ isActive }) => cx('text-[13px] font-medium tracking-wider text-accent uppercase hover:underline underline-offset-8', isActive && 'underline')}>
              Sale
            </NavLink>
          </nav>
          <div className="ml-auto hidden w-full max-w-xs md:block">
            <SearchBox />
          </div>
          <button type="button" className="ml-auto flex size-11 items-center justify-center md:hidden" aria-label="Search" onClick={() => setMobileSearch((v) => !v)}>
            <Icon name="search" />
          </button>
          <button type="button" onClick={() => panels.set('cart')} className="relative -mr-2 flex size-11 items-center justify-center" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
            <Icon name="bag" className="size-6" />
            {count > 0 && (
              <span className={cx('absolute top-1 right-0.5 flex min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[11px] leading-5 font-semibold text-white tabular transition-transform', bump && 'scale-125')}>
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        </Container>
        {mobileSearch && (
          <Container className="animate-fade pb-3 md:hidden">
            <SearchBox autoFocus onDone={() => setMobileSearch(false)} />
          </Container>
        )}
      </div>
    </header>
    </>
  );
}
