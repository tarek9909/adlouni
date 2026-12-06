import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { Container, Icon } from '../ui/kit.tsx';
import { ABOUT, hasPage, helpPages } from './links.ts';

export function Footer() {
  const cfg = useConfig();
  const waShown = cfg.data?.store.whatsappNumber?.trim();
  const wa = waShown?.replace(/\D/g, '');
  const phone = cfg.data?.store.phone?.trim();
  const tel = phone?.replace(/[^\d+]/g, '');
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
            {(cfg.data?.categories ?? []).filter((c) => !c.parent_id).slice(0, 5).map((c) => (
              <li key={c.id}><Link className="hover:text-ink" to={`/c/${c.slug}`}>{c.name}</Link></li>
            ))}
            <li><Link className="text-accent hover:underline" to="/sale">Sale &amp; deals</Link></li>
          </ul>
        </div>
        <div>
          <p className="text-[12px] font-semibold tracking-widest uppercase">Help</p>
          <ul className="mt-4 space-y-2.5 text-sm text-ink-2">
            {hasPage(cfg.data, ABOUT) && <li><Link className="hover:text-ink" to={`/pages/${ABOUT}`}>About us</Link></li>}
            {helpPages(cfg.data).map((p) => (
              <li key={p.slug}><Link className="hover:text-ink" to={`/pages/${p.slug}`}>{p.label}</Link></li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-[12px] font-semibold tracking-widest uppercase">Talk to us</p>
          <ul className="mt-4 space-y-3 text-sm text-ink-2">
            {phone && tel && (
              <li>
                <a className="inline-flex items-center gap-2 hover:text-ink" href={`tel:${tel}`}>
                  <Icon name="phone" className="size-[18px]" /> <span dir="ltr">{phone}</span>
                </a>
              </li>
            )}
            {wa && (
              <li>
                <a className="inline-flex items-center gap-2 hover:text-ink" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${waShown}`}>
                  <Icon name="whatsapp" className="size-[18px]" /> WhatsApp <span dir="ltr">{waShown}</span>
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
