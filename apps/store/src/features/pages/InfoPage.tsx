import { useMemo } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { hasPage, helpPages } from '../../app/links.ts';
import { ApiError, errorText } from '../../data/api.ts';
import { useConfig, usePage } from '../../data/queries.ts';
import { markdownToHtml } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Crumbs, ErrorBox, Eyebrow, Icon, Lines, Skeleton } from '../../ui/kit.tsx';
import '../../styles/routes/info.css';

/**
 * The FAQs page as questions that open (docs/store-restyle-plan.md, D8): each "### question"
 * heading and the lines under it, or, in older text, each "**Question?** answer". Text before the
 * first question stays a paragraph.
 */
export function faqsOf(md: string): { intro: string; items: { q: string; a: string }[] } | null {
  const parts = md.split(/^###\s+/m);
  if (parts.length < 2) {
    const bold = [...md.matchAll(/\*\*([^*]+?\?)\*\*\s*([\s\S]*?)(?=\*\*[^*]+?\?\*\*|$)/g)];
    if (bold.length < 2) return null;
    return { intro: md.slice(0, bold[0]!.index).trim(), items: bold.map((m) => ({ q: m[1]!.trim(), a: m[2]!.trim() })) };
  }
  const [intro = '', ...rest] = parts;
  return {
    intro: intro.trim(),
    items: rest.map((chunk) => {
      const [q = '', ...a] = chunk.split(/\r?\n/);
      return { q: q.trim(), a: a.join('\n').trim() };
    }),
  };
}

export default function InfoPage() {
  const { slug = '' } = useParams();
  const cfg = useConfig();
  const q = usePage(slug);
  const faqs = useMemo(() => (q.data && slug === 'faqs' ? faqsOf(q.data.body_markdown) : null), [q.data, slug]);
  const html = useMemo(() => (q.data && !faqs ? markdownToHtml(q.data.body_markdown) : ''), [q.data, faqs]);
  useSeo(q.data?.title);
  // About us became its own page
  if (slug === 'about-us') return <Navigate to="/about" replace />;
  if (q.isLoading)
    return (
      <div className="wrap info">
        <div className="crumb">
          <Skeleton className="sk-line" style={{ width: 160 }} />
        </div>
        <Skeleton style={{ height: 60, width: '50%', marginTop: 40 }} />
        <Skeleton style={{ height: 240, marginTop: 32 }} />
      </div>
    );
  if (q.error instanceof ApiError && q.error.status === 404) return <NotFoundBody />;
  if (q.error || !q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  const email = cfg.data?.store.contactEmail;
  const waShown = cfg.data?.store.whatsappNumber?.trim();
  const wa = waShown?.replace(/\D/g, '');
  const phone = cfg.data?.store.phone?.trim();
  const branches = cfg.data?.branches ?? [];
  return (
    <div className="wrap info">
      <Crumbs items={[{ label: q.data.title }]} />
      <div className="info-in">
        <nav className="info-nav" aria-label="Help pages">
          <p className="label">Help</p>
          {helpPages(cfg.data).map((p) => (
            <Link key={p.slug} className="ul" to={`/pages/${p.slug}`} aria-current={p.slug === slug ? 'page' : undefined}>
              {p.label}
            </Link>
          ))}
          <Link className="ul" to="/about">
            About us
          </Link>
        </nav>
        <article className="info-a">
          <Eyebrow>Help</Eyebrow>
          <h1 className="d2" data-rv="lines">
            <Lines lines={[q.data.title]} />
          </h1>
          <div className="info-b">
            {faqs ? (
              <>
                {faqs.intro && <div dangerouslySetInnerHTML={{ __html: markdownToHtml(faqs.intro) }} />}
                <div className="pp-acc">
                  {faqs.items.map((f, i) => (
                    <details key={i} className="acc" open={i === 0}>
                      <summary>
                        {f.q} <Icon name="plus" />
                      </summary>
                      <div className="acc-body" dangerouslySetInnerHTML={{ __html: markdownToHtml(f.a) }} />
                    </details>
                  ))}
                </div>
              </>
            ) : (
              <div dangerouslySetInnerHTML={{ __html: html }} />
            )}
            {slug === 'contact' && (
              <ul className="info-c">
                {phone && (
                  <li>
                    <Icon name="phone" />
                    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} dir="ltr">
                      {phone}
                    </a>
                  </li>
                )}
                {wa && (
                  <li>
                    <Icon name="whatsapp" />
                    <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
                      WhatsApp <span dir="ltr">{waShown}</span>
                    </a>
                  </li>
                )}
                {email && (
                  <li>
                    <Icon name="mail" />
                    <a href={`mailto:${email}`}>{email}</a>
                  </li>
                )}
                {branches.map((b) => (
                  <li key={b.name}>
                    <Icon name="pin" />
                    <span>
                      {b.name}, {b.address}
                      {b.hours ? ` · ${b.hours}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {slug !== 'contact' && (email || wa) && hasPage(cfg.data, 'contact') && (
            <div className="info-more" data-rv="">
              <p className="d4">Still need a hand?</p>
              <p className="muted">{wa ? 'Message us on WhatsApp and we will reply.' : `Write to ${email} and we will reply.`}</p>
              <Link className="lnk" to="/pages/contact">
                Contact us <Icon name="arrow" />
              </Link>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}

function NotFoundBody() {
  return (
    <div className="wrap empty empty-page">
      <p className="eyebrow">Page not found</p>
      <h1 className="d2">
        This page is <em>not here</em>
      </h1>
      <Link className="lnk" to="/">
        Back to the shop <Icon name="arrow" />
      </Link>
    </div>
  );
}
