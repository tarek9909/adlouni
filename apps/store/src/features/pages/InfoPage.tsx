import { useMemo } from 'react';
import { useParams } from 'react-router';
import { ApiError, errorText } from '../../data/api.ts';
import { usePage } from '../../data/queries.ts';
import { markdownToHtml } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Container, ErrorBox, Skeleton } from '../../ui/kit.tsx';

export default function InfoPage() {
  const { slug = '' } = useParams();
  const q = usePage(slug);
  const html = useMemo(() => (q.data ? markdownToHtml(q.data.body_markdown) : ''), [q.data]);
  useSeo(q.data?.title);
  if (q.isLoading)
    return (
      <Container className="max-w-3xl py-12">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="mt-8 h-64" />
      </Container>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Container className="py-24 text-center">
        <p className="font-display text-3xl">Page not found</p>
        <ButtonLink to="/" variant="outline" className="mt-8">
          Home
        </ButtonLink>
      </Container>
    );
  if (q.error || !q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  return (
    <Container className="max-w-3xl pt-10 sm:pt-16">
      <h1 className="font-display text-4xl font-medium tracking-tight sm:text-5xl">{q.data.title}</h1>
      <article
        className="mt-8 text-[16px] leading-relaxed text-ink-2 [&_a]:text-ink [&_a]:underline [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:text-ink [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:font-semibold [&_h3]:text-ink [&_li]:my-1 [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-4 [&_strong]:text-ink [&_ul]:list-disc"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </Container>
  );
}
