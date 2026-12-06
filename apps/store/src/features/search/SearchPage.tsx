import { useSearchParams } from 'react-router';
import { errorText } from '../../data/api.ts';
import { useSearch } from '../../data/queries.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Container, ErrorBox } from '../../ui/kit.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const s = useSearch(q, 48);
  useSeo(q ? `Search: ${q}` : 'Search');
  return (
    <Container className="pt-8 sm:pt-12">
      <p className="text-[13px] tracking-widest text-ink-2 uppercase">Search</p>
      <h1 className="font-display text-3xl font-medium tracking-tight sm:text-4xl">{q ? `“${q}”` : 'What are you looking for?'}</h1>
      {q.length < 2 ? (
        <p className="mt-4 text-ink-2">Type at least 2 letters in the search box.</p>
      ) : s.error ? (
        <ErrorBox message={errorText(s.error)} onRetry={() => s.refetch()} />
      ) : s.data && !s.data.length ? (
        <div className="mt-10 flex flex-col items-start gap-4">
          <p className="text-ink-2">Nothing found. Try another word, or browse what's new.</p>
          <ButtonLink to="/" variant="outline">
            Back to the shop
          </ButtonLink>
        </div>
      ) : (
        <>
          {s.data && <p className="mt-2 text-ink-2">{s.data.length === 48 ? '48+ results' : `${s.data.length} ${s.data.length === 1 ? 'result' : 'results'}`}</p>}
          <div className="mt-8">
            <ProductGrid items={s.data} loading={s.isLoading} count={8} priorityFirst={2} />
          </div>
        </>
      )}
    </Container>
  );
}
