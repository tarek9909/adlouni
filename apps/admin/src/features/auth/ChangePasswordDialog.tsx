import { useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '../../data/api.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

/**
 * Account menu → Change password. Needs the current password. The server then signs out the
 * person's other dashboard sessions and ends the assistant apps they connected (claude.ai etc.).
 */
export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const short = password.length > 0 && password.length < 10;
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready = current.length > 0 && password.length >= 10 && confirm === password;

  function close(v: boolean) {
    if (busy) return;
    if (!v) {
      setCurrent('');
      setPassword('');
      setConfirm('');
      setError(null);
    }
    onOpenChange(v);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ ok: true; assistantConnectionsEnded: number }>('/auth/password', { currentPassword: current, newPassword: password });
      const n = r.assistantConnectionsEnded;
      toast.success(n ? `Password changed. ${n === 1 ? 'One assistant app was' : `${n} assistant apps were`} disconnected; sign in again there.` : 'Password changed. Other devices were signed out.');
      setBusy(false);
      close(false);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close} size="sm" title="Change password" description="Other devices are signed out, and connected assistant apps (like claude.ai) must sign in again.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        <TextField label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={short ? 'Use at least 10 characters.' : null} />
        <TextField label="Repeat new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={mismatch ? 'The passwords do not match.' : null} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => close(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!ready}>
            Save password
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
