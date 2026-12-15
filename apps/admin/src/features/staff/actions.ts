import { toast } from 'sonner';
import { meKey, type Area, type Level } from '../../auth/session.ts';
import { defineAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';

export interface StaffRow {
  id: number;
  name: string;
  email: string;
  role: 'owner' | 'staff';
  is_active: boolean;
  /** invited, and has not chosen a password yet */
  pending: boolean;
  last_login_at: string | null;
}
export interface StaffDetail extends StaffRow {
  updated_at: string;
  permissions: Partial<Record<Area, Level>>;
}
export type Perms = Partial<Record<Area, Level | null>>;

/** Same access, treating an area set to "none" and a missing area as equal (View → None must not look like a change). */
export function samePerms(a: Perms, b: Perms): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<Area>;
  for (const k of keys) if ((a[k] ?? null) !== (b[k] ?? null)) return false;
  return true;
}

/** What the API says about an invite: whether the email really went out, and the link when it did not. */
export interface InviteOutcome {
  emailSent: boolean;
  inviteLink?: string;
}

export const invite = defineAction({
  id: 'staff.invite',
  area: 'owner',
  level: 'edit',
  describe: (i: { name: string; email: string }) => `Invite ${i.name} (${i.email})`,
  run: (i: { name: string; email: string; role: 'owner' | 'staff'; permissions: Perms }) => api.post<StaffDetail & InviteOutcome>('/staff', i),
  invalidates: () => [qk.staff.all],
  // the toast depends on whether email is on: see notifyInvite
  success: false,
});

export const resendInvite = defineAction({
  id: 'staff.resendInvite',
  area: 'owner',
  level: 'edit',
  describe: (i: { id: number; name: string }) => `Send ${i.name} a new invite link`,
  run: (i: { id: number; name: string; email: string }) => api.post<InviteOutcome>(`/staff/${i.id}/invite`, {}),
  invalidates: (i) => [qk.staff.all, qk.staff.detail(i.id)],
  success: false,
});

export const updateStaff = defineAction({
  id: 'staff.update',
  area: 'owner',
  level: 'edit',
  describe: (i: { id: number }) => `Update staff #${i.id}`,
  run: (i: { id: number; self?: boolean; etag: string | null; patch: { name?: string; role?: 'owner' | 'staff'; isActive?: boolean; permissions?: Perms } }) => api.patch<StaffDetail>(`/staff/${i.id}`, i.patch, { ifMatch: i.etag }),
  // changing your own name or role must also refresh the signed-in session (menu, areas, owner pages)
  invalidates: (i) => [qk.staff.all, qk.staff.detail(i.id), ...(i.self ? [meKey] : [])],
  success: () => 'Saved',
});

async function copyLink(link: string) {
  try {
    await navigator.clipboard.writeText(link);
    toast.success('Link copied. Send it to them yourself; it works for 7 days.');
  } catch {
    // no clipboard access (an insecure page): show the link so it can be copied by hand
    toast.message('Copy this link and send it to them', { description: link, duration: 60_000 });
  }
}

/**
 * Says what happened to an invite. With email on: "Invite sent". With email off the person was
 * still saved, so the owner gets a Copy link button to pass the link on by hand.
 */
export function notifyInvite(o: InviteOutcome, to: { name: string; email: string }, again = false) {
  if (o.emailSent) {
    toast.success(again ? `New invite sent to ${to.email}` : `Invite sent to ${to.email}`);
    return;
  }
  toast.warning(`${again ? 'New invite link made' : 'Invite saved'}, but email is off: copy the link and send it to ${to.name} yourself.`, {
    duration: 30_000,
    action: o.inviteLink ? { label: 'Copy link', onClick: () => void copyLink(o.inviteLink!) } : undefined,
  });
}
