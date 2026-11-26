export function money(cents: number | null | undefined): string {
  if (cents == null) return '';
  const v = cents / 100;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export const cx = (...c: Array<string | false | null | undefined | 0>) => c.filter(Boolean).join(' ');

/** "2 d 4 h", "3 h 12 min", "45 min" until a date; null when past */
export function timeLeft(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - now;
  if (!(ms > 0)) return null;
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m % 60} min`;
  return `${Math.max(1, m)} min`;
}

export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Lebanese numbers by default: "70 123 456" → "+96170123456" (mirrors the API) */
export function normalizePhone(input: string, cc = '961'): string | null {
  let d = input.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  if (d.startsWith('+')) return /^\+\d{8,15}$/.test(d) ? d : null;
  d = d.replace(/^0+/, '');
  if (d.startsWith(cc) && d.length > cc.length + 6) return `+${d}`;
  const full = `+${cc}${d}`;
  return /^\+\d{8,15}$/.test(full) ? full : null;
}

/** Safe Markdown → HTML for info pages (escapes HTML; links only http(s), mailto, tel, site paths). */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inline(s: string): string {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (/^(https?:\/\/|mailto:|tel:|\/)/i.test(u) ? `<a href="${u}"${u.startsWith('/') ? '' : ' target="_blank" rel="noopener noreferrer"'}>${t}</a>` : t));
}
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flush();
      close();
    } else if (h) {
      flush();
      close();
      const n = h[1]!.length + 1;
      out.push(`<h${n}>${inline(h[2]!)}</h${n}>`);
    } else if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) {
        close();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ul ?? ol)![1]!)}</li>`);
    } else {
      close();
      para.push(line.trim());
    }
  }
  flush();
  close();
  return out.join('\n');
}
