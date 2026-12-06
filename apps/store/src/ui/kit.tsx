import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import type { Images } from '../data/types.ts';
import { cx, money } from '../lib/format.ts';

type Variant = 'primary' | 'outline' | 'ghost' | 'light';
const v: Record<Variant, string> = {
  primary: 'bg-ink text-cream hover:bg-black/85 disabled:bg-ink/40',
  outline: 'border border-ink bg-paper text-ink hover:bg-ink hover:text-cream disabled:opacity-40',
  ghost: 'text-ink hover:bg-soft disabled:opacity-40',
  light: 'bg-white text-ink hover:bg-white/90',
};
const s = { sm: 'h-9 px-4 text-[13px]', md: 'h-12 px-6 text-sm', lg: 'h-14 px-8 text-[15px]' };
export const btn = (variant: Variant = 'primary', size: keyof typeof s = 'md', extra?: string) =>
  cx('inline-flex select-none items-center justify-center gap-2 rounded-[2px] font-medium tracking-wide uppercase transition-colors disabled:pointer-events-none', v[variant], s[size], extra);

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof s; loading?: boolean }>(function Button(
  { variant = 'primary', size = 'md', loading, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={btn(variant, size, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <Spinner />}
      {children}
    </button>
  );
});

export function ButtonLink({ variant = 'primary', size = 'md', className, ...rest }: LinkProps & { variant?: Variant; size?: keyof typeof s }) {
  return <Link className={btn(variant, size, className)} {...rest} />;
}

export const Spinner = () => <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />;

export function Icon({ name, className = 'size-5' }: { name: 'bag' | 'search' | 'menu' | 'close' | 'chevron-left' | 'chevron-right' | 'chevron-down' | 'minus' | 'plus' | 'whatsapp' | 'check' | 'filter' | 'ruler' | 'trash' | 'truck' | 'phone'; className?: string }) {
  const p: Record<string, ReactNode> = {
    bag: <path d="M6 7h12l-1 13H7L6 7Zm3 0V6a3 3 0 0 1 6 0v1" />,
    search: <path d="m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z" />,
    menu: <path d="M3 6h18M3 12h18M3 18h18" />,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    'chevron-left': <path d="m15 18-6-6 6-6" />,
    'chevron-right': <path d="m9 18 6-6-6-6" />,
    'chevron-down': <path d="m6 9 6 6 6-6" />,
    minus: <path d="M5 12h14" />,
    plus: <path d="M12 5v14M5 12h14" />,
    check: <path d="m5 12 5 5L20 7" />,
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
    ruler: <path d="M3 17 17 3l4 4L7 21l-4-4Zm4-4 2 2m2-6 2 2m2-6 2 2" />,
    trash: <path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
    phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />,
    truck: <path d="M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" />,
    whatsapp: <path d="M4 20l1.3-3.9A8 8 0 1 1 8 19l-4 1Zm5-11c0 4 2 6 6 6l1-1.5-2-1-1 1c-1 0-2.5-1.5-2.5-2.5l1-1-1-2L9 9Z" />,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {p[name]}
    </svg>
  );
}

/**
 * Responsive product photo: the API's 400/800/1600 WebP renditions with srcset and sizes,
 * a fixed aspect ratio (no layout shift), lazy unless it is the first thing on screen.
 */
export function Photo({ img, alt, sizes, ratio = 'aspect-[4/5]', priority, className }: { img: Images | null | undefined; alt: string; sizes: string; ratio?: string; priority?: boolean; className?: string }) {
  return (
    <div className={cx('relative overflow-hidden bg-soft', ratio, className)}>
      {img && (
        <img
          src={img.medium}
          srcSet={`${img.small} 400w, ${img.medium} 800w, ${img.large} 1600w`}
          sizes={sizes}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          draggable={false}
        />
      )}
    </div>
  );
}

export function Price({ cents, was, className }: { cents: number; was?: number | null; className?: string }) {
  return (
    <span className={cx('inline-flex flex-wrap items-baseline gap-x-2 tabular', className)}>
      <span className={was ? 'font-semibold' : ''}>{money(cents)}</span>
      {was ? (
        <s className="text-[0.85em] text-ink-3">
          <span className="sr-only">was </span>
          {money(was)}
        </s>
      ) : null}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center" role="alert">
      <p className="font-display text-lg">Something went wrong</p>
      <p className="max-w-sm text-sm text-ink-2">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-10', className)}>{children}</div>;
}
