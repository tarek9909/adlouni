import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meKey } from '../../auth/session.ts';
import { api } from '../../data/api.ts';
import { mockMedia, renderApp } from '../../test-utils.tsx';
import { notifyInvite, samePerms, updateStaff } from './actions.ts';
import StaffPage from './StaffPage.tsx';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());
beforeEach(() => vi.clearAllMocks());

describe('P5.2 your own changes refresh the session', () => {
  it('refreshes /auth/me only when the saved person is you', () => {
    expect(updateStaff.invalidates({ id: 1, self: true, etag: null, patch: { name: 'New' } }, undefined)).toContainEqual(meKey);
    expect(updateStaff.invalidates({ id: 2, self: false, etag: null, patch: { name: 'New' } }, undefined)).not.toContainEqual(meKey);
    expect(updateStaff.invalidates({ id: 2, etag: null, patch: {} }, undefined)).not.toContainEqual(meKey);
  });
});

describe('P5.18 the form is not dirty after View → None', () => {
  it('treats none and missing as the same access', () => {
    expect(samePerms({ orders: 'view', products: null }, { orders: 'view' })).toBe(true);
    expect(samePerms({ orders: null }, {})).toBe(true);
    expect(samePerms({ orders: 'view' }, { orders: 'edit' })).toBe(false);
    expect(samePerms({ orders: null }, { orders: 'view' })).toBe(false);
    expect(samePerms({}, { orders: 'view' })).toBe(false);
  });
});

describe('P5.3 what the invite toast says', () => {
  it('email on: a plain "sent"', () => {
    notifyInvite({ emailSent: true }, { name: 'Lea', email: 'lea@x.test' });
    expect(toast.success).toHaveBeenCalledWith('Invite sent to lea@x.test');
    expect(toast.warning).not.toHaveBeenCalled();
  });
  it('email off: saved but not sent, with a Copy link button that copies the link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    notifyInvite({ emailSent: false, inviteLink: 'https://admin.test/reset/abc' }, { name: 'Lea', email: 'lea@x.test' });
    expect(toast.success).not.toHaveBeenCalled();
    const [text, opts] = vi.mocked(toast.warning).mock.calls[0]!;
    expect(text).toMatch(/Invite saved, but email is off: copy the link/);
    expect(text).toMatch(/Lea/);
    expect(opts!.action).toMatchObject({ label: 'Copy link' });
    await (opts!.action as unknown as { onClick: () => void }).onClick();
    expect(writeText).toHaveBeenCalledWith('https://admin.test/reset/abc');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Link copied/)));
  });
  it('shows the link when the clipboard is not available', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    notifyInvite({ emailSent: false, inviteLink: 'https://admin.test/reset/zzz' }, { name: 'Lea', email: 'lea@x.test' }, true);
    const [text, opts] = vi.mocked(toast.warning).mock.calls[0]!;
    expect(text).toMatch(/New invite link made/);
    await (opts!.action as unknown as { onClick: () => void }).onClick();
    await waitFor(() => expect(toast.message).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ description: 'https://admin.test/reset/zzz' })));
  });
});

describe('StaffPage', () => {
  const list = [
    { id: 1, name: 'Owner One', email: 'owner@x.test', role: 'owner', is_active: true, pending: false, last_login_at: '2026-12-14T10:00:00Z' },
    { id: 2, name: 'Pending Pat', email: 'pat@x.test', role: 'staff', is_active: true, pending: true, last_login_at: null },
  ];
  const detail = { ...list[1]!, updated_at: '2026-12-01T00:00:00Z', permissions: { orders: 'view' } };
  beforeEach(() => {
    mockMedia(true);
    vi.spyOn(api, 'get').mockResolvedValue({ items: list });
    vi.spyOn(api, 'getWithEtag').mockResolvedValue({ data: detail, etag: 'e1' } as never);
  });

  it('marks people who have not set a password, and lets you reach each row from the keyboard', async () => {
    const user = userEvent.setup();
    renderApp(<StaffPage />);
    expect(await screen.findByText('Pending Pat')).toBeInTheDocument();
    expect(screen.getAllByText('Invite pending').length).toBeGreaterThan(0);
    const row = screen.getByText('Pending Pat').closest('tr')!;
    expect(row).toHaveAttribute('tabindex', '0');
    row.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: 'Resend invite' })).toBeInTheDocument();
  });

  it('Resend invite calls the API; with email off the toast offers the link', async () => {
    const user = userEvent.setup();
    const post = vi.spyOn(api, 'post').mockResolvedValue({ emailSent: false, inviteLink: 'https://admin.test/reset/new' });
    renderApp(<StaffPage />, { route: '/staff?id=2' });
    await user.click(await screen.findByRole('button', { name: 'Resend invite' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/2/invite', {}));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(vi.mocked(toast.warning).mock.calls[0]![1]!.action).toMatchObject({ label: 'Copy link' });
  });

  it('saving a change to yourself refreshes the session', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getWithEtag).mockResolvedValue({ data: { ...list[0]!, updated_at: 'x', permissions: {} }, etag: 'e' } as never);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ ...list[0]!, updated_at: 'y', permissions: {} });
    const { client } = renderApp(<StaffPage />, { route: '/staff?id=1' });
    const inv = vi.spyOn(client, 'invalidateQueries');
    const name = await screen.findByLabelText('Name');
    await user.type(name, 'x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    await waitFor(() => expect(inv).toHaveBeenCalledWith({ queryKey: meKey }));
  });

  it('View → None leaves the Save button off (not dirty)', async () => {
    const user = userEvent.setup();
    renderApp(<StaffPage />, { route: '/staff?id=2' });
    await screen.findByRole('button', { name: 'Resend invite' });
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    const group = screen.getByRole('radiogroup', { name: 'Products access' });
    // set Products to View, then back to None: no change from the saved access
    await user.click(within_(group, 'View'));
    expect(save).toBeEnabled();
    await user.click(within_(group, 'None'));
    expect(save).toBeDisabled();
  });
});

function within_(group: HTMLElement, name: string) {
  return Array.from(group.querySelectorAll('button,[role=radio]')).find((b) => b.textContent === name) as HTMLElement;
}
