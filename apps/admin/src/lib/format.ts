/** Money is cents everywhere in the API; the dashboard shows dollars. */
export function money(cents: number | null | undefined): string {
  if (cents == null) return '—';
  const v = cents / 100;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "40" / "40.5" / "$40.50" → 4050 ; empty or invalid → null */
export function parseMoney(input: string): number | null {
  const s = input.replace(/[$,\s]/g, '');
  if (s === '') return null;
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

let tz = 'Asia/Beirut';
const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function setTimeZone(z: string) {
  if (z === tz) return;
  tz = z;
  fmtCache.clear();
}
export const timeZone = () => tz;

function fmt(key: string, opts: Intl.DateTimeFormatOptions) {
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts });
    fmtCache.set(key, f);
  }
  return f;
}
const toDate = (d: string | Date | number) => (d instanceof Date ? d : new Date(d));

const yearOf = (d: Date) => fmt('y', { year: 'numeric' }).format(d);
/** "5 Dec, 14:30"; the year is added when the date is not in the current year ("5 Dec 2025, 14:30"). */
export const dateTime = (d: string | Date | null | undefined) => {
  if (!d) return '—';
  const dt = toDate(d);
  const sameYear = yearOf(dt) === yearOf(new Date());
  return fmt(sameYear ? 'dt' : 'dty', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' }).format(dt);
};
/** The moment N×24 hours before now, as an ISO string (the start of a "last N days" window). */
export const daysAgoIso = (days: number, now: number = Date.now()) => new Date(now - days * 86_400_000).toISOString();
export const dateOnly = (d: string | Date | null | undefined) =>
  d ? fmt('d', { day: 'numeric', month: 'short', year: 'numeric' }).format(toDate(d)) : '—';
export const dayLabel = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(day ?? '—') : fmt('dl', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
};

export function relative(d: string | Date | null | undefined): string {
  if (!d) return '—';
  const diff = (Date.now() - toDate(d).getTime()) / 1000;
  if (diff < 0) return dateTime(d);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d ago`;
  return dateOnly(d);
}

/** Store-local calendar day "YYYY-MM-DD" for a moment. */
export function localDay(d: Date = new Date()): string {
  const p = fmt('ymd', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Offset of the store time zone from UTC at a given moment, in minutes. */
function tzOffsetMinutes(at: Date): number {
  const p = fmt('off', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}
/** "2026-12-01T09:30" typed in store time → ISO UTC string */
export function localInputToIso(v: string): string | null {
  if (!v) return null;
  const guess = new Date(`${v.length === 16 ? `${v}:00` : v}Z`);
  if (Number.isNaN(guess.getTime())) return null;
  // two passes handle the hour around a daylight-saving change
  let t = guess.getTime() - tzOffsetMinutes(guess) * 60000;
  t = guess.getTime() - tzOffsetMinutes(new Date(t)) * 60000;
  return new Date(t).toISOString();
}
/** ISO UTC → "YYYY-MM-DDTHH:mm" in store time for <input type=datetime-local> */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() + tzOffsetMinutes(d) * 60000).toISOString().slice(0, 16);
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const num = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('en-US'));

/** Local phone input → E.164 (+961 default). One rule for the store, the dashboard and the API. */
export { normalizePhone } from '@adlouni/pricing/phone';

export function whatsappUrl(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export const cx = (...c: Array<string | false | null | undefined | 0>) => c.filter(Boolean).join(' ');
