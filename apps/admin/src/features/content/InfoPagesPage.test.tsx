import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../data/api.ts';
import { mockMedia, renderApp } from '../../test-utils.tsx';
import InfoPagesPage, { hasPlaceholder, PLACEHOLDER_WARNING } from './InfoPagesPage.tsx';

beforeEach(() => mockMedia(true));
afterEach(() => vi.restoreAllMocks());

describe('P2.2 placeholder text on an info page', () => {
  it('finds the seed marker', () => {
    expect(hasPlaceholder('[Write your terms here.]')).toBe(true);
    expect(hasPlaceholder('Our story.\n\n[Write the rest here.]')).toBe(true);
    expect(hasPlaceholder('Exchange within 7 days.')).toBe(false);
  });

  it('the list marks a page that still has it, and only that page', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      items: [
        { id: 1, slug: 'terms', title: 'Terms', updated_at: '2026-12-01T00:00:00Z', has_placeholder: true },
        { id: 2, slug: 'delivery', title: 'Delivery', updated_at: '2026-12-01T00:00:00Z', has_placeholder: false },
      ],
    });
    renderApp(<InfoPagesPage />);
    expect(await screen.findAllByText(PLACEHOLDER_WARNING)).toHaveLength(1);
  });

  it('the editor shows the red warning while the text holds the marker, and drops it once replaced', async () => {
    const page = { id: 1, slug: 'terms', title: 'Terms', updated_at: '2026-12-01T00:00:00Z', body_markdown: '[Write your terms here.]' };
    vi.spyOn(api, 'get').mockImplementation((path: string) => Promise.resolve(path === '/pages' ? { items: [{ ...page, has_placeholder: true }] } : page));
    renderApp(<InfoPagesPage />, { route: '/?id=1' });
    await waitFor(() => expect(screen.getAllByText(new RegExp(PLACEHOLDER_WARNING)).length).toBeGreaterThan(1)); // list row and editor
    const box = screen.getByLabelText('Text') as HTMLTextAreaElement;
    await userEvent.clear(box);
    await userEvent.type(box, 'Pay on delivery.');
    await waitFor(() => expect(screen.getAllByText(new RegExp(PLACEHOLDER_WARNING))).toHaveLength(1)); // the list row still says so until saved
  });
});
