import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Home, Users } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test-utils.tsx';
import type { AreaLink } from './areas.ts';
import { CommandMenu } from './CommandMenu.tsx';

const links = ['A', 'B', 'C', 'D'].map((l, i) => ({ to: `/${l}`, label: `Area ${l}`, icon: i % 2 ? Users : Home, need: 'orders', group: 'sell' }) as unknown as AreaLink);

describe('P5.14 command menu keeps the highlighted item in view', () => {
  it('scrolls the active item into view (nearest) as the arrow keys move', async () => {
    const user = userEvent.setup();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderApp(<CommandMenu open onOpenChange={() => {}} links={links} />);
    const input = await screen.findByRole('combobox');
    scroll.mockClear();
    await user.type(input, '{ArrowDown}{ArrowDown}');
    const ids = scroll.mock.instances.map((el) => (el as HTMLElement).id);
    expect(ids.at(-1)).toBe(input.getAttribute('aria-activedescendant'));
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' });
    // moving back up scrolls again
    scroll.mockClear();
    await user.type(input, '{ArrowUp}');
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});
