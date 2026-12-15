import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { errorText } from '../data/api.ts';
import { prefetchProduct, useConfig, useHome, useSearch } from '../data/queries.ts';
import type { Card } from '../data/types.ts';
import { Button, Icon, Photo, Price } from '../ui/kit.tsx';
import { Layer } from '../ui/Layer.tsx';

window.__searchLoaded = true;

function Row({ p, onGo }: { p: Card; onGo: () => void }) {
  const qc = useQueryClient();
  return (
    <Link className="srow" to={`/products/${p.slug}`} onClick={onGo} onPointerEnter={() => prefetchProduct(qc, p.slug)}>
      <Photo img={p.image} alt="" sizes="58px" pack />
      <span className="srow-t">
        {p.category && <em>{p.category}</em>}
        {p.title}
      </span>
      <Price cents={p.priceCents} was={p.originalPriceCents} />
    </Link>
  );
}

/** The short line a screen reader announces as the results change (the results themselves are not announced). */
export function searchStatus(q: string, hits: Card[] | undefined, failed: boolean): string {
  if (failed) return 'Search failed. Try again.';
  if (!hits) return 'Searching';
  if (!hits.length) return `No pieces match ${q}`;
  return `${hits.length} ${hits.length === 1 ? 'piece' : 'pieces'} for ${q}`;
}

/**
 * The results part of the search layer. `q` is the query the shown `hits` belong to: while a newer
 * query loads, the older results stay on screen (dimmed) under their own heading, never under the new words.
 */
export function SearchResults({ q, hits, loading, error, onRetry, onGo, onAll }: { q: string; hits: Card[] | undefined; loading: boolean; error: unknown; onRetry: () => void; onGo: () => void; onAll: () => void }) {
  if (!hits && error)
    return (
      <div className="srch-none" role="alert">
        <p className="d4">The search didn&rsquo;t work.</p>
        <p className="muted">{errorText(error)}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  if (!hits) return <p className="muted">Searching…</p>;
  if (!hits.length)
    return (
      <div className="srch-none" style={loading ? { opacity: 0.5 } : undefined}>
        <p className="d4">Nothing matches “{q}”.</p>
        <p className="muted">Try a category or a colour, such as “navy” or “quarter-zip”.</p>
      </div>
    );
  return (
    <div style={loading ? { opacity: 0.5, transition: 'opacity 0.2s' } : undefined}>
      <p className="label">
        {hits.length > 6 ? 'Top results' : `${hits.length} ${hits.length === 1 ? 'piece' : 'pieces'}`} for “{q}”
      </p>
      <div className="srch-rows">
        {hits.slice(0, 6).map((p) => (
          <Row key={p.id} p={p} onGo={onGo} />
        ))}
      </div>
      <button type="button" className="lnk" onClick={onAll}>
        See all results <Icon name="arrow" />
      </button>
    </div>
  );
}

/** Search from anywhere: drops from the top, shows categories and featured pieces until you type. */
export default function SearchLayer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const cfg = useConfig();
  const home = useHome();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 180);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!open) {
      setText('');
      setQ('');
    }
  }, [open]);
  const s = useSearch(q, 7);
  const hits = q.length >= 2 ? s.data : undefined;
  // the words the shown results belong to (older ones while a new search loads)
  const answered = useRef('');
  useEffect(() => {
    if (s.data && !s.isPlaceholderData) answered.current = q;
  }, [s.data, s.isPlaceholderData, q]);
  const shownQ = s.isPlaceholderData ? answered.current || q : q;
  const all = () => {
    const t = text.trim();
    if (t.length < 2) return;
    onClose();
    navigate(`/search?q=${encodeURIComponent(t)}`);
  };
  const cats = (cfg.data?.categories ?? []).filter((c) => !c.parent_id);
  const counts = new Map((home.data?.categories ?? []).map((c) => [c.id, c.product_count]));
  return (
    <Layer open={open} onClose={onClose} side="top" label="Search">
      <div className="srch wrap">
        <div className="srch-top">
          <p className="eyebrow">Search the store</p>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search">
            <Icon name="close" />
          </button>
        </div>
        <form
          className="srch-form"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            all();
          }}
        >
          <label className="sr" htmlFor="q">
            Search products
          </label>
          <Icon name="search" />
          <input id="q" type="search" autoComplete="off" data-autofocus placeholder="Jackets, hoodies, a colour…" value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="search" maxLength={100} />
          <Button size="sm" type="submit">
            Search
          </Button>
        </form>
        <p className="sr" role="status" aria-live="polite">
          {q.length >= 2 ? searchStatus(shownQ, hits, !!s.error && !hits) : ''}
        </p>
        <div className="srch-body">
          {q.length < 2 ? (
            <div className="srch-idle">
              <div>
                <p className="label">Categories</p>
                <div className="srch-chips">
                  {cats.map((c) => (
                    <Link key={c.id} className="chip" to={`/c/${c.slug}`} onClick={onClose}>
                      {c.name} {counts.get(c.id) ? <span className="muted num">{counts.get(c.id)}</span> : null}
                    </Link>
                  ))}
                </div>
              </div>
              {(home.data?.featured.length ?? 0) > 0 && (
                <div>
                  <p className="label">Featured now</p>
                  <div className="srch-rows">
                    {home.data!.featured.slice(0, 4).map((p) => (
                      <Row key={p.id} p={p} onGo={onClose} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <SearchResults q={shownQ} hits={hits} loading={s.isFetching} error={s.error} onRetry={() => s.refetch()} onGo={onClose} onAll={all} />
          )}
        </div>
      </div>
    </Layer>
  );
}
