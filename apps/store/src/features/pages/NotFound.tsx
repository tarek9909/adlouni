import { Link } from 'react-router';
import { panels } from '../../app/ui-state.ts';
import { useConfig } from '../../data/queries.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Icon, Lines } from '../../ui/kit.tsx';
import '../../styles/routes/info.css';

export default function NotFound() {
  useSeo('Page not found');
  const cfg = useConfig();
  return (
    <div className="wrap empty empty-page lost">
      <span className="lost-n" aria-hidden>
        404
      </span>
      <p className="eyebrow">Page not found</p>
      <h1 className="d2" data-rv="lines">
        <Lines lines={['This page is', <em key="r">not on the rail.</em>]} />
      </h1>
      <p className="muted">It may have moved, or the piece has sold out. The rest of the store is right here.</p>
      <div className="lost-a">
        <ButtonLink to="/">
          Back to the shop <Icon name="arrow" className="arr" />
        </ButtonLink>
        <Button variant="outline" onClick={() => panels.set('search')}>
          <Icon name="search" /> Search
        </Button>
      </div>
      <div className="srch-chips">
        {(cfg.data?.categories ?? [])
          .filter((c) => !c.parent_id)
          .map((c) => (
            <Link key={c.id} className="chip" to={`/c/${c.slug}`}>
              {c.name}
            </Link>
          ))}
      </div>
    </div>
  );
}
