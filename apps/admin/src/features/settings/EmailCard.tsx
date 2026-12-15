import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Mail, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { meKey } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { Badge, Card, ErrorState, InlineAlert, Skeleton } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';
import { isEmail } from './validate.ts';

interface EmailView {
  gmailAddress: string;
  fromName: string;
  senderAddress: string;
  hasPassword: boolean;
  mode: 'gmail' | 'server' | 'test' | 'off';
}
const key = ['settings', 'email'] as const;

const saveEmail = defineAction({
  id: 'settings.email',
  area: 'owner',
  level: 'edit',
  describe: (i: { gmailAddress: string }) => `Send email from ${i.gmailAddress}`,
  run: (i: { gmailAddress: string; fromName: string; senderAddress: string; appPassword?: string }) => api.put<EmailView>('/settings/email', i),
  invalidates: () => [key, ['loyalty'], meKey],
  success: () => 'Gmail connected',
});
const disconnectEmail = defineAction({
  id: 'settings.emailOff',
  area: 'owner',
  level: 'edit',
  describe: () => 'Disconnect Gmail',
  run: () => api.del<EmailView>('/settings/email'),
  invalidates: () => [key, ['loyalty'], meKey],
  success: () => 'Gmail disconnected',
});
const testEmail = defineAction({
  id: 'settings.emailTest',
  area: 'owner',
  level: 'edit',
  describe: (i: { to: string }) => `Send a test email to ${i.to}`,
  run: (i: { to: string }) => api.post<{ ok: true }>('/settings/email/test', i),
  invalidates: () => [],
  success: (_o, i) => `Test email sent to ${i.to}. Check that inbox (and its spam folder).`,
});

/**
 * Settings → Email: connect the Gmail account the store sends from (campaign codes, staff
 * notices). Google needs an "app password" for this, not the account's normal password.
 */
/** Everything the store sends by email, so the owner knows what turning it on (or off) changes. */
export const EMAIL_KINDS =
  'It sends: order messages and code offers to customers, campaign codes, and notices to staff and you (invites, password resets, new orders, low stock).';

/** Gmail connected, server email (SMTP) on, or off. */
export function emailBadge(mode: EmailView['mode'] | undefined) {
  if (mode === 'gmail') return <Badge tone="ok">Gmail connected</Badge>;
  if (mode === 'server' || mode === 'test') return <Badge tone="ok">Server email on</Badge>;
  if (mode === 'off') return <Badge>Not connected</Badge>;
  return undefined;
}

export function EmailCard({ ownerEmail }: { ownerEmail: string }) {
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<EmailView>('/settings/email', { signal }) });
  const save = useAction(saveEmail);
  const off = useAction(disconnectEmail);
  const test = useAction(testEmail);
  const [v, setV] = useState({ gmailAddress: '', fromName: '', senderAddress: '', appPassword: '' });
  const [editing, setEditing] = useState(false);
  const [testTo, setTestTo] = useState(ownerEmail);
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  useEffect(() => {
    if (q.data) setV({ gmailAddress: q.data.gmailAddress, fromName: q.data.fromName, senderAddress: q.data.senderAddress, appPassword: '' });
  }, [q.data]);

  const mode = q.data?.mode;
  const connected = mode === 'gmail';
  // email already goes out through the server's own mail setup (SMTP): not Gmail, but not off either
  const serverMail = mode === 'server' || mode === 'test';

  async function submit() {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(v.gmailAddress.trim())) return setError('Enter the Gmail address.');
    if (v.senderAddress.trim() && !/^\S+@\S+\.\S+$/.test(v.senderAddress.trim())) return setError('Enter a valid sender email address, or leave it empty.');
    const pw = v.appPassword.replace(/\s+/g, '');
    if (pw && !/^[a-zA-Z]{16}$/.test(pw)) return setError('An app password is 16 letters. Google shows it in 4 groups of 4, like “abcd efgh ijkl mnop”.');
    if (!pw && !(q.data?.hasPassword && q.data.gmailAddress === v.gmailAddress.trim().toLowerCase())) return setError('Paste the app password from Google.');
    const r = await save.run({ gmailAddress: v.gmailAddress.trim(), fromName: v.fromName.trim(), senderAddress: v.senderAddress.trim(), appPassword: pw || undefined }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) });
    if (r) setEditing(false);
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2" id="email">
          <Mail className="size-4" /> Email (Gmail)
        </span>
      }
      actions={emailBadge(mode)}
    >
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-40" />
      ) : connected && !editing ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
            <span>
              Emails go out from <span className="font-medium">{q.data.senderAddress || q.data.gmailAddress}</span>
              {q.data.senderAddress && <> (sent through {q.data.gmailAddress})</>} as “{q.data.fromName}”. {EMAIL_KINDS}
            </span>
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <TextField label="Send a test to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} className="min-w-56 flex-1" />
            <Button variant="outline" loading={test.pending} disabled={!/^\S+@\S+\.\S+$/.test(testTo)} onClick={() => test.run({ to: testTo.trim() })}>
              Send test
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Change account, sender or password
            </Button>
            <Button variant="ghost" size="sm" icon={<Unplug className="size-4" />} onClick={() => setConfirmOff(true)}>
              Disconnect
            </Button>
          </div>
          <p className="text-[12px] text-ink-3">A normal Gmail account sends to about 500 people a day (2,000 with Google Workspace). Bigger campaigns stop at the limit and you press Retry the next day.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {serverMail && (
            <div className="flex flex-col gap-3 rounded-sm border border-line p-3">
              <p className="flex items-start gap-2 text-sm">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
                <span>Email is on: it goes out through the server’s own mail setup, not Gmail. {EMAIL_KINDS} Connect Gmail below only if you want it to come from your own address.</span>
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <TextField label="Send a test to" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} className="min-w-56 flex-1" />
                <Button variant="outline" loading={test.pending} disabled={!isEmail(testTo)} onClick={() => test.run({ to: testTo.trim() })}>
                  Send test
                </Button>
              </div>
            </div>
          )}
          <ol className="list-decimal space-y-1 rounded-sm bg-muted px-4 py-3 pl-8 text-[13px] text-ink-2">
            <li>Use a Gmail account with 2-Step Verification turned on.</li>
            <li>
              Open{' '}
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                Google app passwords <ExternalLink className="size-3" />
              </a>
              , create one named “Store”, and copy the 16 letters.
            </li>
            <li>Paste them below. Your normal Gmail password will not work here.</li>
          </ol>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Gmail address" type="email" autoComplete="off" value={v.gmailAddress} onChange={(e) => setV((x) => ({ ...x, gmailAddress: e.target.value }))} placeholder="yourstore@gmail.com" />
            <TextField label="Sender name" optional hint="What customers see as the sender" value={v.fromName} maxLength={80} onChange={(e) => setV((x) => ({ ...x, fromName: e.target.value }))} placeholder="Adlouni" />
          </div>
          <TextField
            label="Sender email"
            type="email"
            optional
            autoComplete="off"
            value={v.senderAddress}
            maxLength={190}
            onChange={(e) => setV((x) => ({ ...x, senderAddress: e.target.value }))}
            placeholder={v.gmailAddress || 'orders@yourstore.com'}
            hint="The address customers see. First add and confirm it in Gmail → Settings → Accounts → “Send mail as”, or Gmail shows the Gmail address instead. Leave empty to use the Gmail address."
          />
          <TextField
            label="App password"
            type="password"
            autoComplete="new-password"
            hint={q.data.hasPassword ? 'Leave empty to keep the saved one.' : '16 letters from Google. It is stored encrypted and never shown again.'}
            value={v.appPassword}
            onChange={(e) => setV((x) => ({ ...x, appPassword: e.target.value }))}
            placeholder="abcd efgh ijkl mnop"
          />
          <div className="flex gap-2">
            <Button loading={save.pending} onClick={submit}>
              {connected ? 'Save' : 'Connect Gmail'}
            </Button>
            {editing && (
              <Button variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title="Disconnect Gmail?"
        description="Campaigns stop emailing codes (they go to the WhatsApp list instead) and staff notices stop until you connect again."
        confirmLabel="Disconnect"
        danger
        onConfirm={() => off.run(undefined).then(Boolean)}
      />
    </Card>
  );
}
