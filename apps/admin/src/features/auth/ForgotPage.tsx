import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../../data/api.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { AuthShell } from './AuthShell.tsx';

export default function ForgotPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/forgot', { email });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a link to set a new one.">
      {sent ? (
        <div className="flex flex-col gap-4">
          <InlineAlert tone="ok">If {email} belongs to a staff account, a reset link is on its way. It works for 30 minutes.</InlineAlert>
          <Link to="/login" className="text-center text-[13px] text-ink-2 hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <TextField label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          <Button type="submit" loading={busy} disabled={!/^\S+@\S+\.\S+$/.test(email)} className="w-full">
            Send reset link
          </Button>
          <Link to="/login" className="text-center text-[13px] text-ink-2 hover:underline">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthShell>
  );
}
