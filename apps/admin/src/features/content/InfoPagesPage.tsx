import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { relative, cx } from '../../lib/format.ts';
import { markdownToHtml } from '../../lib/markdown.ts';
import { Button } from '../../ui/button.tsx';
import { Field, Segmented, TextArea, TextField } from '../../ui/fields.tsx';
import { Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';

/** The seed's "[Write your … here.]" markers: a page that still has one is not shown to customers. */
export const hasPlaceholder = (text: string) => text.includes('[Write');
export const PLACEHOLDER_WARNING = 'Placeholder text: edit before customers see it';

/** Where the store links each page (apps/store/src/app/links.ts). Any other page opens only from its own address. */
export const LINKED_PAGES: Record<string, string> = {
  delivery: 'menu and footer',
  returns: 'menu and footer',
  'size-guide': 'menu, footer and product pages',
  contact: 'menu, footer and the About page',
  faqs: 'menu and footer',
  privacy: 'footer',
  terms: 'footer and checkout',
};
/** One line saying whether and where the store links a page (audit P6.15). */
export const linkNote = (slug: string) => (slug === 'about-us' ? 'Not used: About us is its own page now' : LINKED_PAGES[slug] ? `Linked from the ${LINKED_PAGES[slug]}` : 'Not linked: reached only by its address');

interface PageRow {
  id: number;
  slug: string;
  title: string;
  updated_at: string;
  /** the text still holds a "[Write your …]" placeholder */
  has_placeholder?: boolean;
}
interface Page extends PageRow {
  body_markdown: string;
}
interface PageBody {
  slug: string;
  title: string;
  bodyMarkdown: string;
}

const savePage = defineAction({
  id: 'content.savePage',
  area: 'content',
  level: 'edit',
  describe: (i: { id?: number; body: PageBody }) => `${i.id ? 'Update' : 'Create'} page “${i.body.title}”`,
  run: (i: { id?: number; body: PageBody }) => (i.id ? api.patch<Page>(`/pages/${i.id}`, i.body) : api.post<Page>('/pages', i.body)),
  invalidates: (i) => [qk.pages.all, ...(i.id ? [qk.pages.detail(i.id)] : [])],
  success: () => 'Page saved',
});
const deletePage = defineAction({
  id: 'content.deletePage',
  area: 'content',
  level: 'edit',
  confirm: 'destructive',
  describe: (i: { id: number; title: string }) => `Delete page “${i.title}”`,
  run: (i: { id: number; title: string }) => api.del(`/pages/${i.id}`).then(() => true),
  invalidates: () => [qk.pages.all],
  success: (_o, i) => `“${i.title}” deleted`,
});

/** List on the left, editor with live preview on the right (stacked on phones). */
export default function InfoPagesPage() {
  const me = useStaff();
  const canEdit = can(me, 'content', 'edit');
  const [f, setF] = useUrlState({ id: '' });
  const list = useQuery({ queryKey: qk.pages.all, queryFn: ({ signal }) => api.get<{ items: PageRow[] }>('/pages', { signal }).then((r) => r.items), staleTime: 5 * 60_000 });
  const selected = f.id === 'new' ? 'new' : f.id ? Number(f.id) : null;

  return (
    <>
      <PageHeader
        title="Info pages"
        description="Delivery, returns, size guide, contact, FAQs, privacy and terms are linked from the store (the note under each page says where). A link shows only while its page exists and has no placeholder text. Any other page opens only from its own address. About us is its own page in the store and is not edited here."
        actions={
          canEdit && (
            <Button icon={<Plus className="size-4" />} onClick={() => setF({ id: 'new' })}>
              New page
            </Button>
          )
        }
      />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card padded={false} className={cx(selected && 'hidden lg:block')}>
          {list.error ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data ? (
            <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : list.data.length ? (
            <ul className="divide-y divide-line">
              {list.data.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setF({ id: String(p.id) })} className={cx('w-full px-4 py-3 text-left hover:bg-surface', selected === p.id && 'bg-muted')}>
                    <span className="block font-medium">{p.title}</span>
                    <span className="text-[12px] text-ink-3">
                      /{p.slug} · {relative(p.updated_at)}
                    </span>
                    <span className="mt-0.5 block text-[12px] text-ink-3">{linkNote(p.slug)}</span>
                    {p.has_placeholder && <span className="mt-0.5 block text-[12px] font-medium text-danger">{PLACEHOLDER_WARNING}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No pages yet" />
          )}
        </Card>
        {selected ? <Editor key={selected} id={selected} canEdit={canEdit} onDone={(id) => setF({ id: id ? String(id) : '' })} /> : <Card className="hidden lg:block"><EmptyState title="Choose a page to edit" /></Card>}
      </div>
    </>
  );
}

function Editor({ id, canEdit, onDone }: { id: number | 'new'; canEdit: boolean; onDone: (id?: number) => void }) {
  const q = useQuery({ queryKey: qk.pages.detail(typeof id === 'number' ? id : 0), queryFn: ({ signal }) => api.get<Page>(`/pages/${id}`, { signal }), enabled: id !== 'new' });
  const save = useAction(savePage);
  const del = useAction(deletePage);
  const [v, setV] = useState<PageBody>({ slug: '', title: '', bodyMarkdown: '' });
  const [base, setBase] = useState<PageBody>(v);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [error, setError] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  useEffect(() => {
    if (q.data) {
      const b = { slug: q.data.slug, title: q.data.title, bodyMarkdown: q.data.body_markdown };
      setV(b);
      setBase(b);
    }
  }, [q.data]);
  const html = useMemo(() => markdownToHtml(v.bodyMarkdown), [v.bodyMarkdown]);
  const dirty = JSON.stringify(v) !== JSON.stringify(base);

  if (id !== 'new' && q.isLoading) return <Skeleton className="h-96" />;
  if (id !== 'new' && q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  async function submit() {
    setError(null);
    if (!v.title.trim()) return setError('Enter a title.');
    if (!/^[a-z0-9-]{2,80}$/.test(v.slug)) return setError('The web address can use lowercase letters, digits and dashes (2–80).');
    if (!v.bodyMarkdown.trim()) return setError('Write the page text.');
    const r = await save.run({ id: id === 'new' ? undefined : id, body: { ...v, title: v.title.trim() } }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) });
    if (r) {
      setBase(v);
      if (id === 'new') onDone(r.id);
    }
  }

  return (
    <Card
      title={id === 'new' ? 'New page' : base.title}
      actions={
        <>
          <Button size="sm" variant="ghost" className="lg:hidden" onClick={() => onDone()}>
            Back
          </Button>
          <Segmented
            ariaLabel="Mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'write', label: 'Write' },
              { value: 'preview', label: 'Preview' },
            ]}
          />
        </>
      }
    >
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        {hasPlaceholder(v.bodyMarkdown) && (
          <InlineAlert tone="danger">
            {PLACEHOLDER_WARNING}. The store hides links to this page until the “[Write …]” text is replaced.
          </InlineAlert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Title" value={v.title} maxLength={160} onChange={(e) => setV((x) => ({ ...x, title: e.target.value, slug: id === 'new' && (!x.slug || x.slug === slugify(x.title)) ? slugify(e.target.value) : x.slug }))} />
          <TextField label="Web address" value={v.slug} maxLength={80} onChange={(e) => setV((x) => ({ ...x, slug: e.target.value.toLowerCase() }))} hint={`/pages/${v.slug || '…'}`} />
        </div>
        {mode === 'write' ? (
          <Field
            label="Text"
            hint={
              v.slug === 'faqs'
                ? 'Write each question as a heading: ### Do I need an account? and the answer on the lines under it. The store shows each question as a line that opens.'
                : v.slug === 'about-us'
                  ? 'The store’s About us page is now the family story with the film; this text is no longer shown there.'
                  : '# Heading, **bold**, *italic*, - list, [link](https://…)'
            }
          >
            <TextArea rows={18} className="font-mono text-[13px]" maxLength={200000} value={v.bodyMarkdown} onChange={(e) => setV((x) => ({ ...x, bodyMarkdown: e.target.value }))} />
          </Field>
        ) : (
          <div
            className="min-h-64 rounded-sm border border-line p-4 text-sm leading-relaxed [&_a]:underline [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:font-serif [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:font-semibold [&_h4]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_ul]:list-disc"
            dangerouslySetInnerHTML={{ __html: html || '<p>Nothing to preview yet.</p>' }}
          />
        )}
        {canEdit && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            {id !== 'new' && (
              <Button variant="ghost" className="text-danger" onClick={() => setConfirmDel(true)}>
                Delete page
              </Button>
            )}
            <div className="flex gap-2 sm:ml-auto">
              {dirty && id !== 'new' && (
                <Button variant="outline" onClick={() => setV(base)}>
                  Discard
                </Button>
              )}
              <Button loading={save.pending} disabled={!dirty} onClick={submit}>
                {id === 'new' ? 'Create page' : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </fieldset>
      {id !== 'new' && (
        <ConfirmDialog
          open={confirmDel}
          onOpenChange={setConfirmDel}
          title={`Delete “${base.title}”?`}
          description="Links to this page from the store will stop working. This cannot be undone."
          confirmLabel="Delete"
          danger
          onConfirm={async () => {
            const r = await del.run({ id, title: base.title });
            if (r) onDone();
            return !!r;
          }}
        />
      )}
    </Card>
  );
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
