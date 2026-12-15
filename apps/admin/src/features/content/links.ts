/**
 * The same cleaning the API applies to a link typed for a slide or the home page (apps/api/src/lib/home-settings.ts
 * normalizeLink), so the form can say what the store will do with it before it is saved (audit P6.11).
 */
export function normalizeLink(input: string): string | null {
  const v = input.trim();
  if (!v || /\s/.test(v) || v.length > 400) return null;
  if (/^\/(?!\/)/.test(v)) return v;
  if (/^https?:\/\//i.test(v)) return URL.canParse(v) ? v : null;
  if (/^(www\.|wa\.me\/)/i.test(v)) {
    const full = `https://${v}`;
    return URL.canParse(full) ? full : null;
  }
  if (/^tel:\+?[\d()-]{3,30}$/i.test(v)) return v;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(v)) return v;
  if (/^[\w-]+(\/[\w%.~-]*)*(\?\S*)?(#\S*)?$/.test(v) && !/^[\w-]*\./.test(v.split('/')[0]!)) return `/${v}`;
  return null;
}

export type LinkNote = { tone: 'info' | 'warn' | 'danger'; text: string } | null;

/** One line under a link field: where the link goes, or what is wrong with it. Nothing for an empty field. */
export function describeLink(input: string): LinkNote {
  if (!input.trim()) return null;
  const n = normalizeLink(input);
  if (n === null) return { tone: 'danger', text: 'The store cannot open this. Use a store path such as /c/jackets, or a full https:// address.' };
  const changed = n !== input.trim() ? ` (saved as ${n})` : '';
  if (n.startsWith('/')) return { tone: 'info', text: `Opens the store page ${n}${changed}` };
  if (n.startsWith('tel:')) return { tone: 'info', text: 'Opens outside the store: calls this number' };
  if (n.startsWith('mailto:')) return { tone: 'info', text: 'Opens outside the store: writes an email' };
  return { tone: 'info', text: `Opens outside the store${changed}` };
}
