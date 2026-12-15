import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { api, errorMessage } from '../../data/api.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { AuthShell } from './AuthShell.tsx';

/** Also used to set the first password from a staff invite link. */
export default function ResetPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const short = password.length > 0 && password.length < 10;
  const mismatch = confirm.length > 0 && confirm !== password;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || short || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/reset', { token, password });
      toast.success('Password saved. Sign in with it.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Choose your password" subtitle="Use at least 10 characters. Staff invited to the dashboard set their first password here too.">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && (
          <InlineAlert tone="danger">
            {error}{' '}
            <Link to="/reset" className="underline">
              Ask for a new link
            </Link>
          </InlineAlert>
        )}
        <TextField label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={short ? 'Use at least 10 characters.' : null} autoFocus />
        <TextField label="Repeat password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={mismatch ? 'The passwords do not match.' : null} />
        <Button type="submit" loading={busy} disabled={password.length < 10 || confirm !== password} className="w-full">
          Save password
        </Button>
      </form>
    </AuthShell>
  );
}
