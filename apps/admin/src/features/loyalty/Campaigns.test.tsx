import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import { CampaignDetail, emptyText } from './Campaigns.tsx';

const TOTAL = 450;
const recipient = (id: number, status = 'pending') => ({ id, customer_id: id, name: `Person ${id}`, phone: `+9617${String(id).padStart(7, '0')}`, email: null, channel: 'whatsapp', status, error: null, sent_at: null, code: `C-${id}`, used_count: 0, customer_email: null, email_opt_out_at: null });
const campaign = {
  id: 5, name: 'Win back', filter_json: { minDeliveredOrders: 0, minSpentCents: 0 }, code_mode: 'personal', shared_code: null, send_email: 0, status: 'done', reward_kind: 'percent', reward_value: 10, min_order_cents: null, valid_days: 30,
  issued_count: TOTAL, recipient_count: TOTAL, emailed_count: 0, email_failed_count: 0, whatsapp_count: TOTAL, error: null, created_at: '2026-12-01T10:00:00.000Z', finished_at: null, used_count: 0, whatsapp_emailable: 0,
};

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('open', vi.fn(() => ({ location: { href: '' }, close: vi.fn() })));
});

function detail(routes: Parameters<typeof mockApi>[0] = {}) {
  const asked: { offset: number; limit: number; status: string | null }[] = [];
  const api = mockApi({
    'GET /loyalty/campaigns/5': ({ url }) => {
      const sp = new URL(url, 'http://x').searchParams;
      const offset = Number(sp.get('offset') ?? 0);
      const limit = Number(sp.get('limit') ?? 50);
      asked.push({ offset, limit, status: sp.get('status') });
      const n = Math.max(0, Math.min(limit, TOTAL - offset));
      return { body: { ...campaign, recipients: Array.from({ length: n }, (_, i) => recipient(offset + i + 1)), hasMore: offset + n < TOTAL } };
    },
    ...routes,
  });
  renderRoute(<CampaignDetail id={5} canEdit onClose={() => {}} />, { client: makeClient() });
  return { api, asked };
}

describe('campaign WhatsApp list (P4.11)', () => {
  it('loads 50 at a time with Load more, past 200, and shows the total', async () => {
    const { asked } = detail();
    expect(await screen.findByText('Showing 50 of 450')).toBeInTheDocument();
    for (let i = 2; i <= 5; i++) {
      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
      expect(await screen.findByText(`Showing ${i * 50} of 450`)).toBeInTheDocument();
    }
    expect(screen.getByText('Person 250')).toBeInTheDocument(); // beyond the old 200 cap
    expect(asked.filter((a) => a.offset > 0).map((a) => a.offset)).toEqual([50, 100, 150, 200]);
    for (let i = 6; i <= 9; i++) {
      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
      await screen.findByText(`Showing ${Math.min(i * 50, 450)} of 450`);
    }
    expect(await screen.findByText('Showing 450 of 450')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  }, 30_000);
});

describe('campaign empty list (P4.12)', () => {
  it('says everyone has been sent when a filter hides the list, and the plain text otherwise', () => {
    expect(emptyText(true, 'whatsapp', false)).toBe('Everyone here has been sent.');
    expect(emptyText(true, 'email', true)).toBe('Everyone here has been sent.');
    expect(emptyText(false, 'whatsapp', false)).toBe('Everyone got it by email.');
    expect(emptyText(false, 'email', true)).toBe('Nobody in this campaign has an email.');
    expect(emptyText(false, 'email', false)).toBe('This campaign was not emailed.');
  });
});

describe('campaign WhatsApp send (P4.13)', () => {
  it('a double click sends once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { api } = detail({ 'POST /loyalty/campaigns/5/recipients/1/whatsapp': async () => { await gate; return { body: { url: 'https://wa.me/1' } }; } });
    const [first] = await screen.findAllByRole('button', { name: 'Send' });
    await userEvent.dblClick(first!);
    release();
    await waitFor(() => expect(api.count('POST /loyalty/campaigns/5/recipients/1/whatsapp')).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(api.count('POST /loyalty/campaigns/5/recipients/1/whatsapp')).toBe(1);
  });
});
