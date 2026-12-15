import { useState } from 'react';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { dateOnly, isoToLocalInput, localInputToIso } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Field, TextInput } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

export const extendCode = defineAction({
  id: 'codes.extend',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id: number; code: string; expiresAt: string }) => `Extend code ${i.code} to ${dateOnly(i.expiresAt)}`,
  run: (i: { id: number; code: string; expiresAt: string }) => api.patch<{ code: string; status: string }>(`/codes/${i.id}`, { expiresAt: i.expiresAt }),
  // a code lives on the codes list, on the order that earned it and on the customer's page
  invalidates: () => [qk.codes.all, qk.orders.all, qk.customers.all],
  success: (o, i) => `${o.code} now runs until ${dateOnly(i.expiresAt)}`,
});

/** A code can be extended while it is active or expired (a disabled code stays disabled: enable it first). */
export const canExtend = (c: { status: string; expires_at: string | null }) => c.expires_at !== null && (c.status === 'active' || c.status === 'expired');

const inThirtyDays = () => isoToLocalInput(new Date(Date.now() + 30 * 86_400_000).toISOString()).slice(0, 10) + 'T23:59';

/** Pick a new expiry date for a code. An expired code becomes active again when the date is in the future. */
export function ExtendCodeDialog({ code, onClose }: { code: { id: number; code: string; status: string; expires_at: string | null } | null; onClose: () => void }) {
  const run = useAction(extendCode);
  const [value, setValue] = useState(inThirtyDays);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    const iso = localInputToIso(value);
    if (!iso || Date.parse(iso) <= Date.now()) return setError('Choose a date in the future.');
    if (code?.expires_at && Date.parse(iso) <= Date.parse(code.expires_at) && code.status === 'active') return setError('Choose a date later than the current expiry.');
    const r = await run.run({ id: code!.id, code: code!.code, expiresAt: iso });
    if (r) onClose();
  }

  return (
    <Dialog
      open={!!code}
      onOpenChange={(v) => !v && onClose()}
      title={`Extend ${code?.code ?? 'code'}`}
      description={code?.expires_at ? `${code.status === 'expired' ? 'Expired' : 'Expires'} ${dateOnly(code.expires_at)}.${code.status === 'expired' ? ' Extending it makes it active again.' : ''}` : undefined}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={run.pending} onClick={save}>
            Extend
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <Field label="New expiry date">
          <TextInput type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
