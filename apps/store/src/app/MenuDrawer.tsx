import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { Drawer } from '../ui/Drawer.tsx';
import { Icon } from '../ui/kit.tsx';
import { ABOUT, hasPage, helpPages } from './links.ts';

window.__menuLoaded = true;

/** Phone and tablet navigation: categories (with sub-categories), sale and deals, about us, help pages. */
export default function MenuDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cfg = useConfig();
  const cats = cfg.data?.categories ?? [];
  const top = cats.filter((c) => !c.parent_id);
  return (
    <Drawer open={open} onClose={onClose} side="left" title="Menu" width="w-[min(360px,88vw)]">
      <nav aria-label="Menu" className="flex flex-col py-2">
        <Link to="/" onClick={onClose} className="flex h-14 items-center justify-between px-5 font-display text-lg tracking-wide hover:bg-soft">
          Home <Icon name="chevron-right" className="size-4 text-ink-3" />
        </Link>
        {top.map((c) => (
          <div key={c.id}>
            <Link to={`/c/${c.slug}`} onClick={onClose} className="flex h-14 items-center justify-between px-5 font-display text-lg tracking-wide hover:bg-soft">
              {c.name} <Icon name="chevron-right" className="size-4 text-ink-3" />
            </Link>
            {cats
              .filter((s) => s.parent_id === c.id)
              .map((s) => (
                <Link key={s.id} to={`/c/${s.slug}`} onClick={onClose} className="flex h-11 items-center px-9 text-[15px] text-ink-2 hover:bg-soft">
                  {s.name}
                </Link>
              ))}
          </div>
        ))}
        <Link to="/sale" onClick={onClose} className="flex h-14 items-center justify-between px-5 font-display text-lg tracking-wide text-accent hover:bg-soft">
          Sale &amp; deals <Icon name="chevron-right" className="size-4" />
        </Link>
        {hasPage(cfg.data, ABOUT) && (
          <Link to={`/pages/${ABOUT}`} onClick={onClose} className="flex h-14 items-center justify-between px-5 font-display text-lg tracking-wide hover:bg-soft">
            About us <Icon name="chevron-right" className="size-4 text-ink-3" />
          </Link>
        )}
        <div className="mx-5 my-3 border-t border-line" />
        {helpPages(cfg.data, ['delivery', 'returns', 'contact']).map(({ slug, label }) => (
          <Link key={slug} to={`/pages/${slug}`} onClick={onClose} className="flex h-11 items-center px-5 text-[15px] text-ink-2 hover:bg-soft">
            {label}
          </Link>
        ))}
      </nav>
    </Drawer>
  );
}
