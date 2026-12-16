import { forwardRef, Fragment, useId, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import type { Images } from '../data/types.ts';
import { cx, money } from '../lib/format.ts';

/* ------------------------------- buttons -------------------------------- */

type Variant = 'primary' | 'outline' | 'light' | 'ghost-light';
type Size = 'sm' | 'md' | 'lg';
const VARIANT: Record<Variant, string> = { primary: '', outline: 'btn-out', light: 'btn-light', 'ghost-light': 'btn-ghost-light' };
const SIZE: Record<Size, string> = { sm: 'btn-sm', md: '', lg: 'btn-lg' };

/** The store's button: the fill wipes up from the bottom on hover (styles/base.css .btn). */
export const btn = (variant: Variant = 'primary', size: Size = 'md', extra?: string | false) => cx('btn', VARIANT[variant], SIZE[size], extra);

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; block?: boolean }>(function Button(
  { variant = 'primary', size = 'md', loading, block, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={btn(variant, size, cx(block && 'btn-block', loading && 'is-busy', className))} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <Spinner />}
      {children}
    </button>
  );
});

export function ButtonLink({ variant = 'primary', size = 'md', block, className, ...rest }: LinkProps & { variant?: Variant; size?: Size; block?: boolean }) {
  return <Link className={btn(variant, size, cx(block && 'btn-block', className))} {...rest} />;
}

/** The text link with an underline that draws away on hover, and an arrow. */
export function TextLink({ children, className, arrow = true, ...rest }: LinkProps & { arrow?: boolean }) {
  return (
    <Link className={cx('lnk', className)} {...rest}>
      {children}
      {arrow && <Icon name="arrow" />}
    </Link>
  );
}

export const Spinner = () => <span className="spin" aria-hidden />;

/* -------------------------------- icons --------------------------------- */

const ICONS = {
  cart: 'M3 4h2.4l2.3 10.5h9.8L19.6 8H5.9M9.5 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  search: 'm21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z',
  menu: 'M3 8h18M3 16h18',
  close: 'M6 6l12 12M18 6 6 18',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  'arrow-l': 'M20 12H4m6-6-6 6 6 6',
  'chev-d': 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'm5 12 5 5L20 7',
  filter: 'M4 7h16M7 12h10M10 17h4',
  ruler: 'M3 17 17 3l4 4L7 21l-4-4Zm4-4 2 2m2-6 2 2m2-6 2 2',
  trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  cash: 'M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6 10v4m12-4v4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  swap: 'M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  pin: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  play: 'M8 5.5v13l11-6.5-11-6.5Z',
  pause: 'M8 5v14M16 5v14',
  sound: 'M4 10v4h3l5 4V6L7 10H4Zm12-1a4 4 0 0 1 0 6m2.5-9a8 8 0 0 1 0 12',
  mute: 'M4 10v4h3l5 4V6L7 10H4Zm12 0 5 4m0-4-5 4',
  g2: 'M4 4h7v16H4zM13 4h7v16h-7z',
  g3: 'M3 4h4.5v16H3zM9.75 4h4.5v16h-4.5zM16.5 4H21v16h-4.5z',
  g4: 'M3 4h3v16H3zM8 4h3v16H8zM13 4h3v16h-3zM18 4h3v16h-3z',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19l-4 1Zm5-11c0 4 2 6 6 6l1-1.5-2-1-1 1c-1 0-2.5-1.5-2.5-2.5l1-1-1-2L9 9Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4l3 2',
  gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13m0-13c-1-3-5-3-5-1s3 1 5 1Zm0 0c1-3 5-3 5-1s-3 1-5 1Z',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z',
  star: 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z',
} as const;
export type IconName = keyof typeof ICONS;

/** One line weight (1.5), round caps, drawn on a 24 grid. Sized by CSS where it sits. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/* ------------------------------ brand marks ------------------------------ */

/** The rotating seal: "DRESSED BY ADLOUNI · SAIDA · SINCE 1977 ·" around an A. */
export function Seal({ size = 132 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <span className="seal" style={{ '--seal': `${size}px` } as CSSProperties} aria-hidden>
      <svg className="seal-ring" viewBox="0 0 100 100">
        <defs>
          <path id={`seal${id}`} d="M50 50m-42 0a42 42 0 1 1 84 0a42 42 0 1 1-84 0" />
        </defs>
        {/* stretched to the circle's length (2π × 42), so the words never run past the end and overlap
            the start (the mockup's ring read "DRESSED BADLOUNI") */}
        <text fontFamily="'DM Sans', sans-serif" fontSize="7.6" fontWeight="500" fill="currentColor">
          <textPath href={`#seal${id}`} textLength="262" lengthAdjust="spacing">
            {'DRESSED BY ADLOUNI · SAIDA · SINCE 1977 ·\u00a0'}
          </textPath>
        </text>
      </svg>
      <span className="a">A</span>
    </span>
  );
}

/** "Adlouni / Saida · 1977" lockup. */
export function Lockup({ name, small }: { name: string; small?: boolean }) {
  return (
    <span className={cx('lock', small && 'lock-s')}>
      <span className="lock-name">{name}</span>
      <span className="lock-sub" aria-hidden>
        Saida · 1977
      </span>
    </span>
  );
}

/* --------------------------------- type --------------------------------- */

/** A heading's lines, each rising out of a mask (data-rv="lines" on the heading starts them). */
export function Lines({ lines }: { lines: ReactNode[] }) {
  return (
    <>
      {lines.map((l, i) => (
        <span key={i} className="ln" style={{ '--i': i } as CSSProperties}>
          <span>{l}</span>
        </span>
      ))}
    </>
  );
}

/** Puts the last word of a title in italics, as the restyle's headlines do. */
export function lastItalic(title: string): ReactNode {
  const m = /^(.*?)(\S+)$/.exec(title.trim());
  if (!m || !m[1]) return <em>{title}</em>;
  return (
    <>
      {m[1]}
      <em>{m[2]}</em>
    </>
  );
}

/**
 * A title written in the dashboard, as lines for <Lines>: *stars* mark the italic words and a new
 * line starts a new line. Without stars the last word is italic (lastItalic).
 */
export function titleLines(title: string): ReactNode[] {
  const lines = title
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const starred = /\*[^*\n]+\*/.test(title);
  return lines.map((l, i) =>
    starred ? (
      <Fragment key={i}>{l.split(/(\*[^*]+\*)/).map((part, j) => (/^\*[^*]+\*$/.test(part) ? <em key={j}>{part.slice(1, -1)}</em> : part))}</Fragment>
    ) : i === lines.length - 1 ? (
      <Fragment key={i}>{lastItalic(l)}</Fragment>
    ) : (
      l
    ),
  );
}

/** A dashboard title as plain text (no stars, one line), for labels and descriptions. */
export const plainTitle = (title: string) => title.replace(/\*/g, '').replace(/\s*\n\s*/g, ' ').trim();

export function Eyebrow({ children, className, rv = true }: { children: ReactNode; className?: string; rv?: boolean }) {
  return (
    <p className={cx('eyebrow', className)} data-rv={rv ? '' : undefined}>
      {children}
    </p>
  );
}

/** Section heading: a label, a display heading whose lines rise, and an optional right-hand part. */
export function SectionHead({ eyebrow, lines, right, as: H = 'h2', size = 'd2' }: { eyebrow: ReactNode; lines: ReactNode[]; right?: ReactNode; as?: 'h1' | 'h2'; size?: 'd1' | 'd2' | 'd3' }) {
  return (
    <div className="sec-h">
      <div>
        <Eyebrow>{eyebrow}</Eyebrow>
        <H className={size} data-rv="lines">
          <Lines lines={lines} />
        </H>
      </div>
      {right && (
        <div className="sec-h-r" data-rv="">
          {right}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- photos -------------------------------- */

/**
 * Responsive photo in a frame: the API's 400/800/1600 WebP renditions with srcset and sizes and a
 * fixed aspect ratio (no layout shift). `pack` shows a product shot whole on a white tile;
 * `rv="mask"` opens the photo from the top as it comes into view.
 */
export function Photo({
  img,
  alt,
  sizes,
  ratio = 'r-45',
  pack,
  tile,
  priority,
  rv,
  plx,
  className,
  imgClassName,
  style,
}: {
  img: Images | null | undefined;
  alt: string;
  sizes: string;
  ratio?: 'r-45' | 'r-34' | 'r-32' | 'r-21' | '';
  pack?: boolean;
  tile?: boolean;
  priority?: boolean;
  rv?: 'mask' | 'fade' | '';
  plx?: number;
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={cx('ph', ratio, (tile ?? pack) && 'ph-tile', className)} data-rv={rv} style={style}>
      {img && <Img img={img} alt={alt} sizes={sizes} priority={priority} className={cx(pack && 'pack', imgClassName)} plx={plx} />}
    </div>
  );
}

export function Img({ img, alt, sizes, priority, className, plx, style }: { img: Images; alt: string; sizes: string; priority?: boolean; className?: string; plx?: number; style?: CSSProperties }) {
  return (
    <img
      src={img.medium}
      srcSet={`${img.small} 400w, ${img.medium} 800w, ${img.large} 1600w`}
      sizes={sizes}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      className={className}
      data-plx={plx}
      style={style}
      draggable={false}
    />
  );
}

export function Price({ cents, was, className }: { cents: number; was?: number | null; className?: string }) {
  return (
    <span className={cx('price', className)}>
      <span>{money(cents)}</span>
      {was ? (
        <s>
          <span className="sr">was </span>
          {money(was)}
        </s>
      ) : null}
    </span>
  );
}

/* ------------------------------ page parts ------------------------------ */

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cx('skeleton', className)} style={style} aria-hidden />;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="wrap empty" role="alert">
      <p className="d3">
        Something went <em>wrong</em>
      </p>
      <p className="muted">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('wrap', className)}>{children}</div>;
}

/** Home / Category / Piece. */
export function Crumbs({ items }: { items: Array<{ to?: string; label: string }> }) {
  return (
    <nav className="crumb" aria-label="Breadcrumb">
      <Link className="ul" to="/">
        Home
      </Link>
      {items.map((it, i) => (
        <span key={i} style={{ display: 'contents' }}>
          <span aria-hidden>/</span>
          {it.to && i < items.length - 1 ? (
            <Link className="ul" to={it.to}>
              {it.label}
            </Link>
          ) : (
            <span aria-current="page">{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}
