import type { ComponentProps } from 'react';
import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { hasPage } from './links.ts';

/** A link to an info page (/pages/:slug) that shows only while the page exists, so no link ends in "Page not found". */
export function PageLink({ slug, ...rest }: { slug: string } & Omit<ComponentProps<typeof Link>, 'to'>) {
  const cfg = useConfig();
  return hasPage(cfg.data, slug) ? <Link to={`/pages/${slug}`} {...rest} /> : null;
}
