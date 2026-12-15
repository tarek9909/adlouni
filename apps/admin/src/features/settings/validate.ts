/** Settings page: the shape of the saved settings, what to check before saving, and readable error texts. */

export interface Branch {
  name: string;
  address: string;
  hours: string;
  mapUrl: string;
}

export interface Settings {
  store: {
    name: string;
    contactEmail: string;
    whatsappNumber: string;
    /** shown with a tap-to-call link under "Talk to us" in the store footer */
    phone: string;
    currency: 'USD';
    timeZone: string;
    defaultCountryCode: string;
  };
  topBarText: string;
  /** the shop's branches, shown on the store's About us and Contact pages */
  branches: Branch[];
  lowStockThreshold: number;
  refusalLimit: number;
  freeDeliveryThresholdCents: number | null;
  ownerNotifyEmail: string;
  templates: {
    confirmOrder: string;
    shipped: string;
    loyaltyCode: string;
    campaignCode: string;
  };
}

export const TEMPLATE_LABELS: Record<keyof Settings['templates'], string> = {
  confirmOrder: 'Order confirmation',
  shipped: 'Order shipped',
  loyaltyCode: 'Loyalty code',
  campaignCode: 'Campaign code',
};

export const EMAIL_RE = /^\S+@\S+\.\S+$/;
export const isEmail = (s: string) => EMAIL_RE.test(s.trim());
/** Same rule as the API: a full web link, http or https only. */
export const isWebLink = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

const BRANCH_FIELDS: Record<string, string> = { name: 'Name', address: 'Address', hours: 'Opening hours', mapUrl: 'Map link' };
const FIELD_LABELS: Record<string, string> = {
  'store.name': 'Store name',
  'store.contactEmail': 'Contact email',
  'store.whatsappNumber': 'WhatsApp number',
  'store.phone': 'Phone number',
  'store.timeZone': 'Time zone',
  'store.defaultCountryCode': 'Country code for phones',
  topBarText: 'Top bar text',
  lowStockThreshold: 'Low stock at',
  refusalLimit: 'Suggest blocking after',
  freeDeliveryThresholdCents: 'Free delivery from',
  ownerNotifyEmail: 'Email me new orders and low stock at',
  branches: 'Branches',
};

/** "branches.0.mapUrl" → "Branch 1 · Map link". Unknown paths fall back to the raw path. */
export function issueLabel(path: string): string {
  const b = /^branches\.(\d+)\.(\w+)$/.exec(path);
  if (b) return `Branch ${Number(b[1]) + 1} · ${BRANCH_FIELDS[b[2]!] ?? b[2]}`;
  const t = /^templates\.(\w+)$/.exec(path);
  if (t) return `Message wording · ${TEMPLATE_LABELS[t[1] as keyof Settings['templates']] ?? t[1]}`;
  return FIELD_LABELS[path] ?? path;
}

/** The server's field errors as one readable text per issue: "Branch 1 · Map link: Enter a full link…". */
export function describeIssues(issues: { path: string; message: string }[]): string {
  return issues.map((i) => (i.path ? `${issueLabel(i.path)}: ${i.message}` : i.message)).join(' ');
}

/**
 * What is wrong with the settings before they are sent, or null. `freeOn` is the switch: the
 * switch alone says whether free delivery exists, so an empty amount is an error, never $0.
 */
export function checkSettings(v: Settings, freeOn: boolean): string | null {
  if (!v.store.name.trim()) return 'Enter the store name.';
  if (!/^[1-9][0-9]{0,3}$/.test(v.store.defaultCountryCode)) return 'The country code is digits only, for example 961.';
  if (v.store.contactEmail.trim() && !isEmail(v.store.contactEmail)) return 'Contact email: enter a valid email address, or leave it empty.';
  if (v.ownerNotifyEmail.trim() && !isEmail(v.ownerNotifyEmail)) return 'Email me new orders and low stock at: enter a valid email address, or leave it empty.';
  if (freeOn && (v.freeDeliveryThresholdCents === null || v.freeDeliveryThresholdCents <= 0)) return 'Free delivery from: enter an amount or turn free delivery off.';
  for (const k of Object.keys(TEMPLATE_LABELS) as (keyof Settings['templates'])[]) if (!v.templates[k].trim()) return `The “${TEMPLATE_LABELS[k]}” message is empty.`;
  for (const [i, b] of (v.branches ?? []).entries()) {
    if (!b.name.trim() || !b.address.trim()) return `Branch ${i + 1} needs a name and an address.`;
    if (b.mapUrl.trim() && !isWebLink(b.mapUrl)) return `Branch ${i + 1} · Map link: enter a full link starting with https://`;
  }
  return null;
}
