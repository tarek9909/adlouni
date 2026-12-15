import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../data/api.ts';
import { renderApp } from '../../test-utils.tsx';
import { AssistantCard } from './AssistantCard.tsx';
import { EmailCard, emailBadge } from './EmailCard.tsx';
import SettingsPage from './SettingsPage.tsx';
import { checkSettings, describeIssues, issueLabel, type Settings } from './validate.ts';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());

const settings = (): Settings => ({
  store: { name: 'Adlouni', contactEmail: 'hi@adlouni.test', whatsappNumber: '+96170123456', phone: '', currency: 'USD', timeZone: 'Asia/Beirut', defaultCountryCode: '961' },
  topBarText: 'Since 1977',
  branches: [{ name: 'Saida', address: 'Main street', hours: '', mapUrl: 'https://maps.test/x' }],
  lowStockThreshold: 3,
  refusalLimit: 2,
  freeDeliveryThresholdCents: 10000,
  ownerNotifyEmail: 'owner@adlouni.test',
  templates: { confirmOrder: 'a', shipped: 'b', loyaltyCode: 'c', campaignCode: 'd' },
});

describe('P5.7 / P5.8 checkSettings and error texts', () => {
  it('passes good settings', () => {
    expect(checkSettings(settings(), true)).toBeNull();
  });
  it('an empty "Free delivery from" is an error while the switch is on, never $0', () => {
    expect(checkSettings({ ...settings(), freeDeliveryThresholdCents: null }, true)).toBe('Free delivery from: enter an amount or turn free delivery off.');
    expect(checkSettings({ ...settings(), freeDeliveryThresholdCents: 0 }, true)).toMatch(/enter an amount or turn free delivery off/);
    // the switch off means no threshold: fine
    expect(checkSettings({ ...settings(), freeDeliveryThresholdCents: null }, false)).toBeNull();
  });
  it('checks both email fields', () => {
    expect(checkSettings({ ...settings(), store: { ...settings().store, contactEmail: 'nope' } }, true)).toMatch(/^Contact email:/);
    expect(checkSettings({ ...settings(), ownerNotifyEmail: 'a@b' }, true)).toMatch(/^Email me new orders and low stock at:/);
    expect(checkSettings({ ...settings(), ownerNotifyEmail: '', store: { ...settings().store, contactEmail: '' } }, true)).toBeNull();
  });
  it('only http(s) map links', () => {
    const s = settings();
    for (const bad of ['javascript:alert(1)', 'www.maps.test', 'ftp://x']) expect(checkSettings({ ...s, branches: [{ ...s.branches[0]!, mapUrl: bad }] }, true), bad).toBe('Branch 1 · Map link: enter a full link starting with https://');
  });
  it('turns server paths into labels', () => {
    expect(issueLabel('branches.0.mapUrl')).toBe('Branch 1 · Map link');
    expect(issueLabel('branches.2.address')).toBe('Branch 3 · Address');
    expect(issueLabel('store.contactEmail')).toBe('Contact email');
    expect(issueLabel('ownerNotifyEmail')).toBe('Email me new orders and low stock at');
    expect(issueLabel('templates.shipped')).toBe('Message wording · Order shipped');
    expect(issueLabel('something.else')).toBe('something.else');
    expect(describeIssues([{ path: 'branches.0.mapUrl', message: 'Enter a full link starting with https://' }, { path: '', message: 'Bad.' }])).toBe('Branch 1 · Map link: Enter a full link starting with https:// Bad.');
  });
});

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/settings') return settings();
      if (path === '/settings/email') return { gmailAddress: '', fromName: '', senderAddress: '', hasPassword: false, mode: 'off' };
      if (path === '/assistant-connections') return { items: [] };
      throw new Error(`unexpected ${path}`);
    });
  });

  it('clearing "Free delivery from" does not save $0: it asks for an amount', async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, 'patch').mockResolvedValue(settings());
    renderApp(<SettingsPage />, { route: '/settings' });
    const amount = await screen.findByLabelText('Free delivery from');
    await user.clear(amount);
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getAllByText(/enter an amount or turn free delivery off/i).length).toBeGreaterThan(0);
  });

  it('turning the switch off sends null (no threshold), not 0', async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ ...settings(), freeDeliveryThresholdCents: null });
    renderApp(<SettingsPage />, { route: '/settings' });
    await user.click(await screen.findByRole('switch', { name: /Free delivery from an amount/ }));
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/settings', { freeDeliveryThresholdCents: null }));
  });

  it('server errors read as "Branch 1 · Map link: …", not as raw paths', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'patch').mockRejectedValue(new ApiError(400, 'validation_failed', 'Some fields are not valid.', [{ path: 'branches.0.mapUrl', message: 'Enter a full link starting with https://' }]));
    renderApp(<SettingsPage />, { route: '/settings' });
    await user.type(await screen.findByLabelText(/^Store name/), 'x');
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Branch 1 · Map link: Enter a full link starting with https://')).toBeInTheDocument();
    expect(screen.queryByText(/branches\.0/)).toBeNull();
  });

  it('Discard clears the error and the edits', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsPage />, { route: '/settings' });
    const amount = await screen.findByLabelText('Free delivery from');
    await user.clear(amount);
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Free delivery from')).toHaveValue('100');
  });

  it('uses the plain labels', async () => {
    renderApp(<SettingsPage />, { route: '/settings' });
    expect(await screen.findByLabelText(/Email me new orders and low stock at/)).toBeInTheDocument();
    expect(screen.getByText('Message wording (WhatsApp and email)')).toBeInTheDocument();
  });

  it('scrolls to #email once the page has loaded', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderApp(<SettingsPage />, { route: '/settings#email' });
    await screen.findByLabelText('Store name');
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect((scroll.mock.instances[0] as HTMLElement).id).toBe('email');
  });
});

describe('P5.5 the email card knows three states', () => {
  const mode = (m: string) =>
    vi.spyOn(api, 'get').mockResolvedValue({ gmailAddress: m === 'gmail' ? 'shop@gmail.com' : '', fromName: 'Adlouni', senderAddress: '', hasPassword: m === 'gmail', mode: m });
  it('Gmail connected', async () => {
    mode('gmail');
    renderApp(<EmailCard ownerEmail="o@x.test" />);
    expect(await screen.findByText('Gmail connected')).toBeInTheDocument();
    expect(screen.getByText(/Emails go out from/)).toBeInTheDocument();
  });
  it('server email (SMTP) on: not "Not connected"', async () => {
    mode('server');
    renderApp(<EmailCard ownerEmail="o@x.test" />);
    expect(await screen.findByText('Server email on')).toBeInTheDocument();
    expect(screen.queryByText('Not connected')).toBeNull();
    expect(screen.getByText(/server’s own mail setup/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send test' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeInTheDocument();
  });
  it('off', async () => {
    mode('off');
    renderApp(<EmailCard ownerEmail="o@x.test" />);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.queryByText(/server’s own mail setup/)).toBeNull();
  });
  it('the badge by mode', () => {
    expect(emailBadge('test')).toBeTruthy();
    expect(emailBadge(undefined)).toBeUndefined();
  });
  it('lists every kind of email it sends', async () => {
    mode('gmail');
    renderApp(<EmailCard ownerEmail="o@x.test" />);
    expect(await screen.findByText(/invites, password resets, new orders, low stock/)).toBeInTheDocument();
  });
  it('P5.6: a failed load shows an error with Try again, not a skeleton for ever', async () => {
    const user = userEvent.setup();
    const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new ApiError(500, 'server_error', 'Something went wrong.')).mockResolvedValue({ gmailAddress: '', fromName: '', senderAddress: '', hasPassword: false, mode: 'off' });
    renderApp(<EmailCard ownerEmail="o@x.test" />);
    expect(await screen.findByText('This could not be loaded')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('P9.3 / P5.6 the assistant card', () => {
  it('says only the owner can connect the assistant for now', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ items: [] });
    renderApp(<AssistantCard />);
    expect(await screen.findByText(/Only the owner can connect the assistant for now/)).toBeInTheDocument();
    expect(screen.getByText(/Staff accounts cannot connect it/)).toBeInTheDocument();
  });
  it('a failed load shows an error with Try again', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new ApiError(500, 'server_error', 'Something went wrong.'));
    renderApp(<AssistantCard />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
