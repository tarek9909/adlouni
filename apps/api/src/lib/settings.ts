import { z } from 'zod';
import { db, type Db, type Tx } from '../db/index.ts';
import { cache, TAGS } from './cache.ts';

/** true for a time zone the runtime knows (IANA names such as Asia/Beirut). */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** An email address, or empty (the setting is optional). */
const optionalEmail = z
  .string()
  .trim()
  .max(190)
  .refine((v) => v === '' || z.email().safeParse(v).success, 'Enter a valid email address.');
/** A link that opens in a browser: http(s) only, so a saved link can never run script (javascript:, data:). */
const webLink = z
  .string()
  .trim()
  .max(400)
  .refine((v) => v === '' || (/^https?:\/\//i.test(v) && URL.canParse(v)), 'Enter a full link starting with https://');

/** Every setting, its validation and its default. Stored one row per key in `settings`. */
export const SettingsSchema = z.object({
  store: z
    .object({
      name: z.string().min(1).max(80),
      contactEmail: optionalEmail,
      whatsappNumber: z.string().max(20),
      // added after launch: a default keeps stored settings without it valid
      phone: z.string().max(30).default(''),
      currency: z.literal('USD'),
      // an unknown zone was saved and then made every report fail with a server error
      timeZone: z.string().min(1).max(60).refine(isTimeZone, 'Use a time zone name such as Asia/Beirut.'),
      defaultCountryCode: z.string().regex(/^[1-9][0-9]{0,3}$/),
    })
    .default({ name: 'Adlouni', contactEmail: '', whatsappNumber: '', phone: '', currency: 'USD', timeZone: 'Asia/Beirut', defaultCountryCode: '961' }),
  topBarText: z.string().max(160).default('Lebanese menswear since 1977'),
  /**
   * Home page sections chosen in the dashboard (docs/store-restyle-plan.md, D5). Anything left
   * empty is picked automatically, so the home page never shows an empty section.
   */
  home: z
    .object({
      // the banner film plays behind the headlines; off shows the slide photos instead
      heroVideo: z.boolean().default(true),
      pieceOfWeek: z.object({ productId: z.number().int().positive(), colourId: z.number().int().positive().nullable().default(null) }).nullable().default(null),
      spotlight: z.object({ categoryId: z.number().int().positive(), productIds: z.array(z.number().int().positive()).max(4).default([]) }).nullable().default(null),
    })
    .default({ heroVideo: true, pieceOfWeek: null, spotlight: null }),
  /** The shop's branches (About us, footer, contact). Hidden on the store while empty. (D7) */
  branches: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        address: z.string().trim().min(1).max(200),
        hours: z.string().trim().max(120).default(''),
        mapUrl: webLink.default(''),
      }),
    )
    .max(10)
    .default([]),
  lowStockThreshold: z.number().int().min(0).max(1000).default(3),
  refusalLimit: z.number().int().min(1).max(20).default(2),
  freeDeliveryThresholdCents: z.number().int().min(0).nullable().default(null),
  ownerNotifyEmail: optionalEmail.default(''),
  templates: z
    .object({
      confirmOrder: z.string().max(1000),
      shipped: z.string().max(1000),
      loyaltyCode: z.string().max(1000),
      campaignCode: z.string().max(1000),
    })
    .default({
      confirmOrder: 'Hello {name}, thank you for your order {order} ({total}). Please reply YES to confirm delivery to: {address}.',
      shipped: 'Hello {name}, your order {order} is on its way. Please have {total} ready in cash.',
      loyaltyCode: 'Thank you {name}! Here is {discount} off your next order with code {code}, valid until {expiry}.',
      campaignCode: 'Hello {name}, a gift for you: {discount} off with code {code}, valid until {expiry}.',
    }),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type SettingKey = keyof Settings;

/**
 * Values saved before the email and map-link checks existed (a typo'd address, a "www…" link)
 * are blanked on read, so one old bad value does not make the whole group fall back to defaults.
 */
function blankInvalidLegacy(raw: Record<string, unknown>): void {
  const bad = (schema: z.ZodType, v: unknown) => typeof v === 'string' && !schema.safeParse(v).success;
  const store = raw.store as Record<string, unknown> | undefined;
  if (store && bad(optionalEmail, store.contactEmail)) store.contactEmail = '';
  if (bad(optionalEmail, raw.ownerNotifyEmail)) raw.ownerNotifyEmail = '';
  if (Array.isArray(raw.branches)) for (const b of raw.branches as Array<Record<string, unknown>>) if (b && bad(webLink, b.mapUrl)) b.mapUrl = '';
}

export async function getSettings(q: Db | Tx = db, fresh = q !== db): Promise<Settings> {
  const load = async () => {
    const rows = await q.selectFrom('settings').select(['key', 'value_json']).execute();
    const raw: Record<string, unknown> = {};
    for (const r of rows) raw[r.key] = r.value_json;
    blankInvalidLegacy(raw);
    // invalid stored values fall back to defaults rather than breaking the store
    const parsed = SettingsSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    const fixed: Record<string, unknown> = {};
    for (const k of Object.keys(SettingsSchema.shape) as SettingKey[]) {
      const one = SettingsSchema.shape[k].safeParse(raw[k]);
      fixed[k] = one.success ? one.data : SettingsSchema.shape[k].parse(undefined);
    }
    return fixed as Settings;
  };
  if (fresh) return load(); // inside a transaction, or asked for: read fresh
  return cache.wrap('settings', 60_000, [TAGS.settings], load);
}

export async function saveSettings(q: Db | Tx, patch: Partial<Settings>, staffId: number | null): Promise<void> {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    await q
      .insertInto('settings')
      .values({ key, value_json: JSON.stringify(value), updated_by_staff_id: staffId })
      .onDuplicateKeyUpdate({ value_json: JSON.stringify(value), updated_by_staff_id: staffId })
      .execute();
  }
  cache.invalidate(TAGS.settings);
}

/** Fills {placeholders} in a message template. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}
