import { useState } from 'react';
import { Link } from 'react-router';
import type { StoreConfig } from '../data/types.ts';
import { cx } from '../lib/format.ts';
import { Icon, Img } from '../ui/kit.tsx';

/** Desktop "Shop" menu: categories in large type, a photo and line for the one under the pointer. */
export default function Mega({ cats, open, onPointerEnter, onPointerLeave }: { cats: StoreConfig['categories']; open: boolean; onPointerEnter: (e: React.PointerEvent) => void; onPointerLeave: (e: React.PointerEvent) => void }) {
  const top = cats.filter((c) => !c.parent_id);
  const [cur, setCur] = useState(0);
  const c = top[cur] ?? top[0];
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
          <Link className="lnk" to="/pages/delivery">
            Delivery <Icon name="arrow" />
          </Link>
          <Link className="lnk" to="/pages/size-guide">
            Size guide <Icon name="arrow" />
          </Link>
        </div>
        <div className="mega-prev">
          <div className="ph r-45">
            {/* photos load when the menu first opens, not with the page */}
            {open && top.map((k, i) => (k.image ? <Img key={k.id} img={k.image} alt="" sizes="300px" className={cx(i === cur && 'on')} /> : null))}
          </div>
          <p className="mega-blurb">{c?.blurb ?? ''}</p>
        </div>
      </div>
    </div>
  );
}

