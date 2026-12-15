import { Link } from 'react-router';
import { useConfig } from '../data/queries.ts';
import { DEFAULT_STORE_NAME } from '../lib/seo.ts';
import { Icon, Seal } from '../ui/kit.tsx';
import { helpPages } from './links.ts';

/** Dark footer uncovered like a curtain as the page ends (styles/shell.css .ftr). */
export function Footer() {
  const cfg = useConfig();
  const name = cfg.data?.store.name ?? DEFAULT_STORE_NAME;
  const waShown = cfg.data?.store.whatsappNumber?.trim();
  const wa = waShown?.replace(/\D/g, '');
  const phone = cfg.data?.store.phone?.trim();
  const tel = phone?.replace(/[^\d+]/g, '');
  const email = cfg.data?.store.contactEmail;
  const branches = cfg.data?.branches ?? [];
  return (
    <footer className="ftr on-dark">
      <div className="wrap ftr-top">
        <div className="ftr-brand">
          <Seal size={112} />
          <p className="d3">
            Dressing Saida’s families <em>since 1977.</em>
          </p>
          <p className="lead">From the eldest to the youngest. Cash on delivery on every order, no account needed.</p>
        </div>
        <nav className="ftr-col" aria-label="Shop">
          <p className="label">Shop</p>
          {(cfg.data?.categories ?? [])
            .filter((c) => !c.parent_id)
            .map((c) => (
              <Link key={c.id} className="ul" to={`/c/${c.slug}`}>
                {c.name}
              </Link>
            ))}
          <Link className="ul" to="/sale">
            Sale &amp; deals
          </Link>
        </nav>
        <nav className="ftr-col" aria-label="Help">
          <p className="label">Help</p>
          <Link className="ul" to="/about">
            About us
          </Link>
          {helpPages(cfg.data).map((p) => (
            <Link key={p.slug} className="ul" to={`/pages/${p.slug}`}>
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="ftr-col">
          <p className="label">Talk to us</p>
          {phone && tel && (
            <a className="ftr-i ul" href={`tel:${tel}`}>
              <Icon name="phone" />
              <span dir="ltr">{phone}</span>
            </a>
          )}
          {wa && (
            <a className="ftr-i ul" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer">
              <Icon name="whatsapp" />
              <span>
                WhatsApp <span dir="ltr">{waShown}</span>
              </span>
            </a>
          )}
          {email && (
            <a className="ftr-i ul" href={`mailto:${email}`}>
              <Icon name="mail" />
              {email}
            </a>
          )}
          <span className="ftr-i">
            <Icon name="truck" />
            Delivery across Lebanon
          </span>
          <span className="ftr-i">
            <Icon name="cash" />
            Cash on delivery
          </span>
          {branches.length > 0 && (
            <Link className="ftr-i ul" to="/about#branches">
              <Icon name="pin" />
              {branches.length} {branches.length === 1 ? 'branch' : 'branches'}
            </Link>
          )}
        </div>
      </div>
      <div className="ftr-word" aria-hidden>
        <span>Adlouni</span>
      </div>
      <div className="ftr-bar">
        <div className="wrap ftr-base">
          <span>
            © {new Date().getFullYear()} {name}
          </span>
          <span>Saida · Lebanon</span>
        </div>
      </div>
    </footer>
  );
}
