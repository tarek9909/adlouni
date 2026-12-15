import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../data/api.ts';
import { mockMedia } from '../test-utils.tsx';
import { BulkBar, DataTable, type Column } from './table.tsx';

interface Row {
  id: number;
  name: string;
}
const rows: Row[] = [
  { id: 1, name: 'Ada' },
  { id: 2, name: 'Bea' },
];
const columns: Column<Row>[] = [
  { key: 'name', header: 'Name', cell: (r) => <span>{r.name}</span>, mobile: 'title' },
  { key: 'id', header: 'No', cell: (r) => r.id, mobile: 'meta' },
];

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
const wrap = (ui: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={['/list']}>
      <Routes>
        <Route path="*" element={<>{ui}<Where /></>} />
      </Routes>
    </MemoryRouter>,
  );

describe.each([
  ['desktop table', true],
  ['phone cards', false],
])('DataTable on %s', (_n, wide) => {
  beforeEach(() => mockMedia(wide));

  it('rows that go to a page have a real link you can Tab to and press Enter on', async () => {
    const user = userEvent.setup();
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} rowHref={(r) => `/people/${r.id}`} rowLabel={(r) => `Open ${r.name}`} />);
    const link = screen.getByRole('link', { name: 'Open Bea' });
    expect(link).toHaveAttribute('href', '/people/2');
    await user.tab();
    expect(screen.getByRole('link', { name: 'Open Ada' })).toHaveFocus();
    await user.tab();
    expect(link).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/people/2');
  });

  it('the whole row still opens on click, once', async () => {
    const user = userEvent.setup();
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} rowHref={(r) => `/people/${r.id}`} />);
    await user.click(screen.getByText('Ada'));
    expect(screen.getByTestId('where')).toHaveTextContent('/people/1');
  });

  it('a link with no label is just called "Open"', () => {
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} rowHref={(r) => `/p/${r.id}`} />);
    expect(screen.getAllByRole('link', { name: 'Open' })).toHaveLength(2);
  });

  it('click-only rows can be focused and opened with Enter or Space', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} onRowClick={onRowClick} />);
    const first = screen.getByText('Ada').closest('[tabindex]') as HTMLElement;
    expect(first).toHaveAttribute('tabindex', '0');
    first.focus();
    await user.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[0]);
    await user.keyboard(' ');
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  it('Enter on a button inside a click-only row is left to the button (the row handler ignores keys from inside it)', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    const inner = vi.fn();
    const cols: Column<Row>[] = [{ key: 'name', header: 'Name', cell: (r) => <button onClick={(e) => { e.stopPropagation(); inner(); }}>{r.name} action</button>, mobile: 'title' }];
    wrap(<DataTable rows={rows} columns={cols} rowKey={(r) => r.id} onRowClick={onRowClick} />);
    screen.getByRole('button', { name: 'Ada action' }).focus();
    await user.keyboard('{Enter}');
    expect(inner).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('rows with neither handler are plain (no tab stop, no link)', () => {
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('[tabindex]')).toBeNull();
  });

  it('a failed "Load more" keeps the rows, says so, and Retry tries the next page again', async () => {
    const user = userEvent.setup();
    const onLoadMore = vi.fn();
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} error={new ApiError(0, 'network', 'No connection to the server. Check your internet and try again.')} hasMore onLoadMore={onLoadMore} />);
    expect(screen.getByText('Ada')).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Couldn’t load more rows/);
    expect(alert).toHaveTextContent(/No connection/);
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('with no more pages, Retry refreshes the list instead', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} error={new Error('x')} onRetry={onRetry} />);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows the full error state (not the inline one) when there are no rows at all', () => {
    wrap(<DataTable rows={undefined} columns={columns} rowKey={(r) => r.id} error={new Error('x')} onRetry={() => {}} />);
    expect(screen.getByText('This could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t load more rows/)).toBeNull();
  });

  it('shows no error line when everything is fine', () => {
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} hasMore onLoadMore={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });
});

describe('DataTable layout', () => {
  it('the header sticks below the 56 px app header', () => {
    mockMedia(true);
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} />);
    expect(document.querySelector('thead')!.className).toMatch(/\bsticky\b/);
    expect(document.querySelector('thead')!.className).toMatch(/\btop-14\b/);
  });
  it('the wrapper only scrolls sideways when the table is wider than its box (a scroll box would stop the header sticking)', () => {
    mockMedia(true);
    wrap(<DataTable rows={rows} columns={columns} rowKey={(r) => r.id} />);
    const wrapper = document.querySelector('table')!.parentElement!;
    expect(wrapper.className).toContain('overflow-x-clip');
    expect(wrapper.className).not.toContain('overflow-x-auto');
  });
});

describe('BulkBar', () => {
  it('sticks below the app header at every width (not under it)', () => {
    render(
      <BulkBar count={2} onClear={() => {}}>
        <button>Do it</button>
      </BulkBar>,
    );
    const bar = screen.getByText('2 selected').parentElement!;
    expect(bar.className).toMatch(/\bsticky\b/);
    expect(bar.className).toMatch(/\btop-14\b/);
    expect(bar.className).not.toMatch(/md:top-2/);
  });
  it('is not shown with nothing selected', () => {
    const { container } = render(<BulkBar count={0} onClear={() => {}}>x</BulkBar>);
    expect(container).toBeEmptyDOMElement();
  });
  it('Clear works', () => {
    const onClear = vi.fn();
    render(<BulkBar count={1} onClear={onClear}>x</BulkBar>);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalled();
  });
});
