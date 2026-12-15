import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import type { StoreConfig } from '../data/types.ts';
import { cx } from '../lib/format.ts';
import { Icon, Img } from '../ui/kit.tsx';
import { helpPages } from './links.ts';

/** Desktop "Shop" menu: categories in large type, a photo and line for the one under the pointer. */
export default function Mega({ cats, open, onPointerEnter, onPointerLeave }: { cats: StoreConfig['categories']; open: boolean; onPointerEnter: (e: React.PointerEvent) => void; onPointerLeave: (e: React.PointerEvent) => void }) {
  const top = cats.filter((c) => !c.parent_id);
  const [cur, setCur] = useState(0);
  const c = top[cur] ?? top[0];
  const cfg = useConfig();
  // photos load when the menu first opens, and then stay: while it closes the last preview fades out with the panel
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (open) setOpened(true);
  }, [open]);
  const side = helpPages(cfg.data, ['delivery', 'size-guide']);
  return (
    <div className="mega" id="mega" aria-label="Shop by category" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} inert={!open}>
      <div className="wrap mega-in">
        <div className="mega-list">
          <p className="eyebrow">Shop by category</p>
          <ul>
            {top.map((k, i) => (
              <li key={k.id} style={{ '--i': i } as React.CSSProperties}>
                <Link to={`/c/${k.slug}`} onPointerEnter={() => setCur(i)} onFocus={() => setCur(i)}>
                  <span>{k.name}</span>
                  {k.product_count ? <sup className="sup num">{k.product_count}</sup> : null}
                  <Icon name="arrow" />
                </Link>
                {cats.some((s) => s.parent_id === k.id) && (
                  <span className="mega-subs">
                    {cats
                      .filter((s) => s.parent_id === k.id)
                      .map((s) => (
                        <Link key={s.id} className="ul" to={`/c/${s.slug}`}>
                          {s.name}
                        </Link>
                      ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="mega-side">
          <Link className="lnk" to="/sale">
            Sale &amp; deals <Icon name="arrow" />
          </Link>
          <Link className="lnk" to="/about">
            About us <Icon name="arrow" />
          </Link>
          {side.map((p) => (
            <Link key={p.slug} className="lnk" to={`/pages/${p.slug}`}>
              {p.slug === 'delivery' ? 'Delivery' : 'Size guide'} <Icon name="arrow" />
            </Link>
          ))}
        </div>
        <div className="mega-prev">
          <div className="ph r-45">
            {/* a category without its own photo shows a piece's photo (cover) */}
            {(open || opened) &&
              top.map((k, i) => {
                const img = k.image ?? k.cover;
                return img ? <Img key={k.id} img={img} alt="" sizes="300px" className={cx(!k.image && 'pack', i === cur && 'on')} /> : null;
              })}
          </div>
          <p className="mega-blurb">{c?.blurb ?? ''}</p>
        </div>
      </div>
    </div>
  );
}

