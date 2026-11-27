import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { Container, Icon } from '../ui/kit.tsx';

const PAGES = [
  { slug: 'delivery', label: 'Delivery' },
  { slug: 'returns', label: 'Returns & exchanges' },
  { slug: 'size-guide', label: 'Size help' },
  { slug: 'contact', label: 'Contact us' },
  { slug: 'faqs', label: 'FAQs' },
  { slug: 'privacy', label: 'Privacy' },
  { slug: 'terms', label: 'Terms' },
];

export function Footer() {
  const cfg = useConfig();
  const wa = cfg.data?.store.whatsappNumber?.replace(/\D/g, '');
  return (
    <footer className="mt-24 border-t border-line bg-soft">
      <Container className="grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="font-display text-xl font-bold tracking-[0.16em] uppercase">{cfg.data?.store.name ?? 'Adlouni Stores'}</p>
          <p className="mt-3 max-w-xs text-sm text-ink-2">Dressing Saida’s families since 1977. From the eldest to the youngest.</p>
          <p className="mt-2 max-w-xs text-sm text-ink-2">Cash on delivery on every order. No account needed.</p>
        </div>
        <div>
          <p className="text-[12px] font-semibold tracking-widest uppercase">Shop</p>
          <ul className="mt-4 space-y-2.5 text-sm text-ink-2">
            <li><Link className="hover:text-ink" to="/shop">New in</Link></li>
            {(cfg.data?.categories ?? []).filter((c) => !c.parent_id).slice(0, 5).map((c) => (
              <li key={c.id}><Link className="hover:text-ink" to={`/c/${c.slug}`}>{c.name}</Link></li>
            ))}
            {cfg.data?.saleOn !== false && <li><Link className="text-accent hover:underline" to="/sale">Sale</Link></li>}
          </ul>
        </div>
        <div>
          <p className="text-[12px] font-semibold tracking-widest uppercase">Help</p>
          <ul className="mt-4 space-y-2.5 text-sm text-ink-2">
            {PAGES.map((p) => (
              <li key={p.slug}><Link className="hover:text-ink" to={`/pages/${p.slug}`}>{p.label}</Link></li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-[12px] font-semibold tracking-widest uppercase">Talk to us</p>
          <ul className="mt-4 space-y-3 text-sm text-ink-2">
            {wa && (
              <li>
                <a className="inline-flex items-center gap-2 hover:text-ink" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
                  <Icon name="whatsapp" className="size-[18px]" /> WhatsApp
                </a>
              </li>
            )}
            {cfg.data?.store.contactEmail && (
              <li><a className="hover:text-ink" href={`mailto:${cfg.data.store.contactEmail}`}>{cfg.data.store.contactEmail}</a></li>
            )}
            <li className="inline-flex items-center gap-2"><Icon name="truck" className="size-[18px]" /> Delivery across Lebanon</li>
          </ul>
        </div>
      </Container>
      <div className="border-t border-line py-5 text-center text-[12px] text-ink-3">© {new Date().getFullYear()} {cfg.data?.store.name ?? 'Adlouni Stores'}</div>
    </footer>
  );
}
