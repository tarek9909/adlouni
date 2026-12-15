import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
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
        <div className="srch-body" aria-live="polite">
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
          ) : !hits ? (
            <p className="muted">Searching…</p>
          ) : hits.length ? (
            <>
              <p className="label">
                {hits.length > 6 ? 'Top results' : `${hits.length} ${hits.length === 1 ? 'piece' : 'pieces'}`} for “{q}”
              </p>
              <div className="srch-rows">
                {hits.slice(0, 6).map((p) => (
                  <Row key={p.id} p={p} onGo={onClose} />
                ))}
              </div>
              <button type="button" className="lnk" onClick={all}>
                See all results <Icon name="arrow" />
              </button>
            </>
          ) : (
            <div className="srch-none">
              <p className="d4">Nothing matches “{q}”.</p>
              <p className="muted">Try a category or a colour, such as “navy” or “quarter-zip”.</p>
            </div>
          )}
        </div>
      </div>
    </Layer>
  );
}
