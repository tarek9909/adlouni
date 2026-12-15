import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../data/api.ts';
import { OWNER_ME, renderApp } from '../../test-utils.tsx';
import { EmailDialog, MessagePreview, OrderEmailDialog } from './email.tsx';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());

describe('P5.10 the order email dialog', () => {
  const order = (email: string | null) => ({ id: 1, number: 'ADL-1', status: 'new', customer: { email } });

  it('cannot send with no recipient, and says why', () => {
    renderApp(<EmailDialog open onOpenChange={() => {}} title="Email" to="" onSend={async () => true} />);
    expect(screen.getByText(/This customer has no email/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send email' })).toBeDisabled();
  });
  it('can send when there is an address', () => {
    renderApp(<EmailDialog open onOpenChange={() => {}} title="Email" to="lea@x.test" onSend={async () => true} />);
    expect(screen.getByText('lea@x.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send email' })).toBeEnabled();
  });
  it('owners are told where to change the words; staff are not sent to a page they cannot open', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ message: 'Hello Lea' });
    const { unmount } = renderApp(<OrderEmailDialog order={order('lea@x.test')} open onOpenChange={() => {}} />);
    expect(await screen.findByText(/Settings → Message wording/)).toBeInTheDocument();
    unmount();
    renderApp(<OrderEmailDialog order={order('lea@x.test')} open onOpenChange={() => {}} />, { me: { ...OWNER_ME, id: 9, role: 'staff', permissions: { orders: 'edit' } } });
    expect(await screen.findByText(/The email also has a button to see the order online/)).toBeInTheDocument();
    expect(screen.queryByText(/Settings/)).toBeNull();
  });
  it('P5.6: a message that fails to load shows an error and Try again, not a grey box for ever', async () => {
    const user = userEvent.setup();
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new ApiError(500, 'server_error', 'Something went wrong.')).mockResolvedValue({ message: 'Hello Lea' });
    renderApp(<OrderEmailDialog order={order('lea@x.test')} open onOpenChange={() => {}} />);
    expect(await screen.findByText(/The message could not be loaded/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Hello Lea')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

});
