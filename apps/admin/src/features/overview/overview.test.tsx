import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../../data/api.ts';
import { renderApp } from '../../test-utils.tsx';
import OverviewPage from './OverviewPage.tsx';

vi.mock('../reports/charts.tsx', () => ({ SalesLine: () => <div>chart</div> }));
afterEach(() => vi.restoreAllMocks());

const overview = {
  range: { from: '2026-12-09', to: '2026-12-15' },
  salesCents: 123456789,
  orders: 12,
  averageOrderCents: 10000,
  waitingConfirmation: 4,
  salesByDay: [{ day: '2026-12-15', salesCents: 100, orders: 1 }],
  topProducts: [],
  lowStock: [],
  loyalty: { issued: 1, used: 0 },
};

describe('OverviewPage', () => {
  beforeEach(() => {
    vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/reports/overview') return overview;
      if (path === '/promotions') return { items: [{ id: 1, name: 'Winter sale', status: 'running', ends_at: '2026-12-31T20:00:00Z', kind: 'percent', value: 20 }] };
      throw new Error(`unexpected ${path}`);
    });
  });

  it('P5.17: "Waiting to confirm" says it ignores the date range', async () => {
    renderApp(<OverviewPage />);
    expect(await screen.findByText(/Right now, any date/)).toBeInTheDocument();
  });

  it('P5.17: a promotion end date is in store time and keeps its year', async () => {
    renderApp(<OverviewPage />);
    expect(await screen.findByText('ends 31 Dec 2026')).toBeInTheDocument();
  });

  it('P5.17: a long figure may wrap and shrinks on narrow screens', async () => {
    renderApp(<OverviewPage />);
    const fig = await screen.findByText('$1,234,567.89');
    expect(fig.className).toMatch(/text-xl/);
    expect(fig.className).toMatch(/sm:text-2xl/);
    expect(fig.className).toMatch(/tabular-nums/);
    expect(fig.className).toMatch(/break-words/);
    expect(fig.closest('div')!.className).toMatch(/min-w-0/);
  });

  it('P5.6: when the promotions card fails it shows an error with Try again, not a skeleton for ever', async () => {
    const user = userEvent.setup();
    let fail = true;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === '/reports/overview') return overview;
      if (path === '/promotions') {
        if (fail) throw new ApiError(500, 'server_error', 'Something went wrong.');
        return { items: [] };
      }
      throw new Error(path);
    });
    renderApp(<OverviewPage />);
    const card = (await screen.findByText('Promotions running now')).closest('section')!;
    expect(await within(card).findByText('This could not be loaded')).toBeInTheDocument();
    fail = false;
    await user.click(within(card).getByRole('button', { name: 'Try again' }));
    expect(await within(card).findByText('No promotions running')).toBeInTheDocument();
  });
});
