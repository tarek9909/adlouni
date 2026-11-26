import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { meKey, useMe, type Me } from '../../auth/session.ts';
import { api, errorMessage } from '../../data/api.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { AuthShell } from './AuthShell.tsx';

/** Only same-app paths are allowed after login, never another site. */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login') ? n : '/');

export default function LoginPage() {
  const { data: me } = useMe();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me) return <Navigate to={next} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const m = await api.post<Me>('/auth/login', { email, password });
      qc.setQueryData(meKey, m);
      navigate(next, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Sign in" subtitle="Store dashboard">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" loading={busy} disabled={!email || !password} className="mt-2 w-full">
          Sign in
        </Button>
        <Link to="/reset" className="text-center text-[13px] text-ink-2 hover:text-ink hover:underline">
          Forgot password?
        </Link>
      </form>
    </AuthShell>
  );
}
