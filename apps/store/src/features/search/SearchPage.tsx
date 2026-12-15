import { Link, useSearchParams } from 'react-router';
import { panels } from '../../app/ui-state.ts';
import { errorText } from '../../data/api.ts';
import { useConfig, useSearch } from '../../data/queries.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, Crumbs, ErrorBox, Icon, Lines } from '../../ui/kit.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const s = useSearch(q, 48);
  const cfg = useConfig();
  useSeo(q ? `Search: ${q}` : 'Search');
  const cats = (cfg.data?.categories ?? []).filter((c) => !c.parent_id);
  const nothing = q.length < 2 || (s.data && !s.data.length);
  return (
    <div className="wrap srp">
      <Crumbs items={[{ label: 'Search' }]} />
      <div className="srp-h">
        <h1 className="d2" data-rv="lines">
          <Lines
            lines={[
              q ? (
                <>
                  Results for <em>“{q}”</em>
                </>
              ) : (
                <>
                  Search <em>the store</em>
                </>
              ),
            ]}
          />
        </h1>
        <Button variant="outline" onClick={() => panels.set('search')}>
          <Icon name="search" /> Search again
        </Button>
      </div>
      {s.error ? (
        <ErrorBox message={errorText(s.error)} onRetry={() => s.refetch()} />
      ) : nothing ? (
        <div className="empty">
          <p className="d3">{q.length >= 2 ? <>Nothing matches <em>yet</em></> : <>What are you <em>looking for?</em></>}</p>
          <p className="muted">Try a category or a colour.</p>
          <div className="srch-chips">
            {cats.map((c) => (
              <Link key={c.id} className="chip" to={`/c/${c.slug}`}>
                {c.name}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <>
          {s.data && (
            <p className="muted num srp-n">
              {s.data.length === 48 ? '48+ pieces' : `${s.data.length} ${s.data.length === 1 ? 'piece' : 'pieces'}`}
            </p>
          )}
          <ProductGrid items={s.data} loading={s.isLoading} count={8} priorityFirst={2} />
        </>
      )}
    </div>
  );
}
