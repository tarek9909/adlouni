import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog, REASON_MAX } from './overlay.tsx';

describe('P4.14 reason boxes stop at what the API keeps', () => {
  it('limits the text to 255 characters and shows a counter', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ConfirmDialog open onOpenChange={() => {}} title="Cancel order" reason={{ label: 'Reason', required: true }} onConfirm={onConfirm} />);
    expect(REASON_MAX).toBe(255);
    const box = screen.getByRole('textbox');
    expect(box).toHaveAttribute('maxlength', '255');
    expect(screen.getByText('0/255')).toBeInTheDocument();
    await user.click(box);
    await user.paste('x'.repeat(300));
    expect((box as HTMLTextAreaElement).value).toHaveLength(255);
    expect(screen.getByText('255/255')).toBeInTheDocument();
  });
  it('a required reason still blocks the button while empty', () => {
    render(<ConfirmDialog open onOpenChange={() => {}} title="Cancel" confirmLabel="Cancel order" reason={{ label: 'Reason', required: true }} onConfirm={() => {}} />);
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeDisabled();
  });
});
