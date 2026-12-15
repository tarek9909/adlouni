import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { DEFAULT_STORE_NAME } from '../lib/seo.ts';
import { Icon, Lockup } from '../ui/kit.tsx';
import { Layer } from '../ui/Layer.tsx';
import { helpPages } from './links.ts';

window.__menuLoaded = true;

/** Phone and tablet menu: large serif links that slide in one after another. */
export default function MenuDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cfg = useConfig();
  const cats = cfg.data?.categories ?? [];
  const top = cats.filter((c) => !c.parent_id);
  let i = 0;
  const at = () => ({ '--i': i++ }) as CSSProperties;
  return (
    <Layer open={open} onClose={onClose} side="left" label="Menu">
      <div className="drw">
        <div className="drw-top">
          <Lockup name={cfg.data?.store.name ?? DEFAULT_STORE_NAME} small />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close menu" data-autofocus>
            <Icon name="close" />
          </button>
        </div>
        <nav className="mnu" aria-label="Menu">
          <Link className="mnu-big" style={at()} to="/" onClick={onClose}>
            Home
          </Link>
          <p className="eyebrow" style={at()}>
            Shop
          </p>
          {top.map((c) => {
            const subs = cats.filter((s) => s.parent_id === c.id);
            return (
              <div key={c.id} style={at()}>
                <Link className="mnu-big" to={`/c/${c.slug}`} onClick={onClose}>
                  {c.name}
                  {c.product_count ? <sup className="sup num">{c.product_count}</sup> : null}
                </Link>
                {subs.length > 0 && (
                  <span className="mnu-sub">
                    {subs.map((s) => (
                      <Link key={s.id} className="ul" to={`/c/${s.slug}`} onClick={onClose}>
                        {s.name}
                      </Link>
                    ))}
                  </span>
                )}
              </div>
            );
          })}
          <Link className="mnu-big" style={at()} to="/sale" onClick={onClose}>
            Sale &amp; deals
          </Link>
          <Link className="mnu-big" style={at()} to="/about" onClick={onClose}>
            About us
          </Link>
        </nav>
        <div className="mnu-foot">
          {helpPages(cfg.data, ['delivery', 'returns', 'size-guide', 'faqs', 'contact']).map((p) => (
            <Link key={p.slug} className="ul" to={`/pages/${p.slug}`} onClick={onClose}>
              {p.label}
            </Link>
          ))}
        </div>
      </div>
    </Layer>
  );
}
