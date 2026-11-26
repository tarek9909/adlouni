import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import { useConfig } from '../../data/queries.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Container } from '../../ui/kit.tsx';

export default function NotFound() {
  useSeo('Page not found');
  const cfg = useConfig();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <Container className="flex flex-col items-center py-24 text-center">
      {/* decorative: drawn by CSS so it is neither read out nor checked as text */}
      <p aria-hidden className="font-display text-7xl font-medium text-ink/15 before:content-['404']" />
      <h1 className="mt-4 font-display text-3xl font-medium">This page doesn't exist</h1>
      <p className="mt-3 text-ink-2">Search for what you need, or start from a category.</p>
      <form
        className="mt-8 flex w-full max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim().length >= 2) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
        }}
      >
        <label htmlFor="nf-q" className="sr-only">
          Search
        </label>
        <input id="nf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-12 min-w-0 flex-1 rounded-[2px] border border-line px-3 outline-none focus:border-ink" />
        <Button type="submit">Search</Button>
      </form>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {(cfg.data?.categories ?? [])
          .filter((c) => !c.parent_id)
          .map((c) => (
            <Link key={c.id} to={`/c/${c.slug}`} className="h-10 rounded-full border border-line px-4 text-sm leading-10 hover:border-ink">
              {c.name}
            </Link>
          ))}
      </div>
      <ButtonLink to="/" variant="ghost" className="mt-8">
        Back to home
      </ButtonLink>
    </Container>
  );
}
