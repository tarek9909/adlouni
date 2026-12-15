import { useQuery } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { Button } from '../../ui/button.tsx';
import { Field, Segmented, TextArea, TextField } from '../../ui/fields.tsx';
import { InlineAlert, Skeleton } from '../../ui/layout.tsx';
import { errorMessage } from '../../data/api.ts';
import { Dialog } from '../../ui/overlay.tsx';

/**
 * Sending customer messages by email instead of WhatsApp. WhatsApp only opens a ready
 * message for staff to send; email goes out from the store's Gmail as soon as staff press
 * Send, so every email first shows who it goes to and what it says.
 */

type Sent = { to: string; subject: string };

export const emailOrderMessage = defineAction({
  id: 'orders.email',
  area: 'orders',
  level: 'edit',
  describe: (i: { id: number; number: string; template: 'confirmOrder' | 'shipped' }) => `Email the ${i.template === 'shipped' ? 'on its way' : 'confirm order'} message for ${i.number}`,
  run: (i: { id: number; number: string; template: 'confirmOrder' | 'shipped' }) => api.post<Sent & { message: string }>(`/orders/${i.id}/email`, { template: i.template }),
  invalidates: () => [],
  success: (o) => `Email sent to ${o.to}`,
});

export const emailCode = defineAction({
  id: 'codes.email',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { id: number; code: string }) => `Email code ${i.code} to its customer`,
  run: (i: { id: number; code: string }) => api.post<Sent>(`/codes/${i.id}/email`),
  invalidates: () => [qk.codes.all, qk.orders.all, qk.customers.all, qk.loyalty.campaigns],
  success: (o, i) => `${i.code} emailed to ${o.to}`,
});

export const emailCustomer = defineAction({
  id: 'customers.email',
  area: 'customers',
  level: 'edit',
  describe: (i: { id: number; subject: string }) => `Email customer #${i.id}: ${i.subject}`,
  run: (i: { id: number; subject: string; text: string }) => api.post<Sent>(`/customers/${i.id}/email`, { subject: i.subject, text: i.text }),
  invalidates: () => [],
  success: (o) => `Email sent to ${o.to}`,
});

export const emailCampaignRecipient = defineAction({
  id: 'loyalty.campaignEmailOne',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { campaignId: number; recipientId: number; name: string }) => `Email the campaign code to ${i.name}`,
  run: (i: { campaignId: number; recipientId: number; name: string }) => api.post<Sent>(`/loyalty/campaigns/${i.campaignId}/recipients/${i.recipientId}/email`),
  invalidates: (i) => [['loyalty', 'campaign', i.campaignId], qk.loyalty.campaigns, qk.codes.all],
  success: (o) => `Code emailed to ${o.to}`,
});

export const emailWhatsappList = defineAction({
  id: 'loyalty.campaignEmailList',
  area: 'codes_loyalty',
  level: 'edit',
  describe: (i: { campaignId: number; count: number }) => `Email the campaign code to ${i.count} customers on the WhatsApp list`,
  run: (i: { campaignId: number; count: number }) => api.post<{ moved: number }>(`/loyalty/campaigns/${i.campaignId}/email-whatsapp-list`),
  invalidates: (i) => [['loyalty', 'campaign', i.campaignId], qk.loyalty.campaigns],
  success: (o) => `Emailing ${o.moved} customers in the background`,
});

/** Whether the store can send email right now (Gmail connected). */
export function useEmailOn(): boolean {
  return !!useStaff().flags.email;
}

/** Why email is not possible yet, with the way to fix it for owners. */
export function EmailOffNote() {
  const me = useStaff();
  return (
    <InlineAlert tone="warn">
      Email is not connected yet.{' '}
      {me.role === 'owner' ? (
        <>
          Connect a Gmail account in{' '}
          <Link className="underline" to="/settings#email">
            Settings
          </Link>{' '}
          first.
        </>
      ) : (
        'Ask the owner to connect a Gmail account in Settings.'
      )}
    </InlineAlert>
  );
}

/** The frame every customer email uses: who it goes to, what it says, and a Send button. */
export function EmailDialog({
  open,
  onOpenChange,
  title,
  to,
  children,
  note,
  onSend,
  disabled,
  sendLabel = 'Send email',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  to: string;
  children?: ReactNode;
  note?: ReactNode;
  onSend: () => Promise<unknown>;
  disabled?: boolean;
  sendLabel?: string;
}) {
  const on = useEmailOn();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !busy && onOpenChange(v)}
      title={title}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            icon={<Mail className="size-4" />}
            loading={busy}
            disabled={!on || !to.trim() || disabled}
            onClick={async () => {
              setBusy(true);
              try {
                if (await onSend()) onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            {sendLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {!on && <EmailOffNote />}
        {to.trim() ? (
          <p className="text-[13px]">
            <span className="text-ink-3">To </span>
            <span className="font-medium">{to}</span>
          </p>
        ) : (
          <InlineAlert tone="warn">This customer has no email. Add one on their page, or use WhatsApp.</InlineAlert>
        )}
        {children}
        {note && <p className="text-[12px] text-ink-3">{note}</p>}
      </div>
    </Dialog>
  );
}

/** The message text as the customer will read it. */
export function MessagePreview({ text, error, onRetry }: { text: string | undefined; error?: unknown; onRetry?: () => void }) {
  if (text === undefined && error)
    return (
      <InlineAlert
        tone="danger"
        action={
          onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          )
        }
      >
        The message could not be loaded. {errorMessage(error)}
      </InlineAlert>
    );
  if (text === undefined) return <Skeleton className="h-20" />;
  return <p className="whitespace-pre-wrap rounded-sm border border-line bg-muted px-3 py-2.5 text-[13px] leading-relaxed">{text}</p>;
}

/** Order page: the confirm or on-its-way message by email, with a link to the order. */
export function OrderEmailDialog({ order, open, onOpenChange }: { order: { id: number; number: string; status: string; customer: { email: string | null } | null }; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [template, setTemplate] = useState<'confirmOrder' | 'shipped'>(order.status === 'shipped' ? 'shipped' : 'confirmOrder');
  const send = useAction(emailOrderMessage);
  const owner = useStaff().role === 'owner';
  // the WhatsApp endpoint gives the same words, and sends nothing
  const preview = useQuery({
    queryKey: ['orders', 'message', order.id, template],
    queryFn: ({ signal }) => api.get<{ message: string }>(`/orders/${order.id}/whatsapp`, { query: { template }, signal }),
    enabled: open,
  });
  return (
    <EmailDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Email ${order.number} to the customer`}
      to={order.customer?.email ?? ''}
      note={
        <>
          The email also has a button to see the order online.
          {/* only owners can open Settings */}
          {owner && ' Change the words in Settings → Message wording.'}
        </>
      }
      onSend={() => send.run({ id: order.id, number: order.number, template })}
    >
      <Field label="Message">
        <Segmented
          ariaLabel="Message"
          value={template}
          onChange={setTemplate}
          options={[
            { value: 'confirmOrder', label: 'Confirm the order' },
            { value: 'shipped', label: 'On its way' },
          ]}
        />
      </Field>
      <MessagePreview text={preview.data?.message} error={preview.error} onRetry={() => preview.refetch()} />
    </EmailDialog>
  );
}

/** Customer page: a message staff write themselves. */
export function CustomerEmailDialog({ customer, storeName, open, onOpenChange }: { customer: { id: number; name: string; email: string | null; email_opt_out_at?: string | null }; storeName: string; open: boolean; onOpenChange: (v: boolean) => void }) {
  const [subject, setSubject] = useState(`A message from ${storeName}`);
  const [text, setText] = useState(`Hello ${customer.name.split(' ')[0] ?? ''},\n\n`);
  const send = useAction(emailCustomer);
  return (
    <EmailDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Email ${customer.name}`}
      to={customer.email ?? ''}
      disabled={!subject.trim() || text.trim().length < 3}
      note={customer.email_opt_out_at ? 'This customer stopped offers by email. Use this for messages about their orders, not for offers.' : 'Replies go to the store Gmail inbox.'}
      onSend={() => send.run({ id: customer.id, subject: subject.trim(), text: text.trim() })}
    >
      <TextField label="Subject" value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} />
      <Field label="Message">
        <TextArea value={text} rows={8} maxLength={5000} onChange={(e) => setText(e.target.value)} />
      </Field>
    </EmailDialog>
  );
}

/** Can this code go to its customer by email? (A personal, active code; the customer has an email and did not stop offers.) */
export const codeEmailable = (c: { phone: string | null; status: string; email: string | null | undefined; optedOut?: string | null }) => !!c.phone && c.status === 'active' && !!c.email && !c.optedOut;
