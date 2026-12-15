import { Dialog as RDialog, DropdownMenu } from 'radix-ui';
import { MoreHorizontal, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../lib/format.ts';
import { Button, IconButton } from './button.tsx';

/** The longest reason the API accepts (activity log and order notes keep 255 characters). */
export const REASON_MAX = 255;

/**
 * Dialog: a centred popup on every screen size (the dashboard has no side panels or
 * bottom sheets). Radix handles focus trap, Escape, scroll lock and aria wiring.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/40" />
        <RDialog.Content
          className={cx(
            'fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-24px)] -translate-x-1/2 -translate-y-1/2 animate-pop-in flex-col rounded-md bg-card shadow-xl focus:outline-none',
            size === 'sm' ? 'max-w-md' : size === 'md' ? 'max-w-lg' : size === 'lg' ? 'max-w-3xl' : 'max-w-5xl',
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <RDialog.Title className="text-base font-semibold">{title}</RDialog.Title>
              {description ? <RDialog.Description className="mt-1 text-[13px] text-ink-2">{description}</RDialog.Description> : <RDialog.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</RDialog.Description>}
            </div>
            <RDialog.Close asChild>
              <IconButton label="Close" size="sm" className="-mt-1 -mr-2">
                <X className="size-4" />
              </IconButton>
            </RDialog.Close>
          </div>
          {children != null && children !== false && <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>}
          {footer && <div className={cx('flex flex-col-reverse gap-2 px-5 py-3 sm:flex-row sm:justify-end', children != null && children !== false && 'border-t border-line')}>{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/** Confirmation with an optional reason box. onConfirm may be async; the dialog closes when it resolves truthy. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger,
  onConfirm,
  reason,
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: (reason: string) => Promise<unknown> | unknown;
  reason?: { label: string; required?: boolean; placeholder?: string };
  children?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const blocked = !!reason?.required && text.trim().length === 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) onOpenChange(v);
        if (!v) setText('');
      }}
      size="sm"
      title={title}
      description={description}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={blocked}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await onConfirm(text.trim());
                if (r !== false) {
                  onOpenChange(false);
                  setText('');
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children || reason ? (
        <>
          {children}
          {reason && (
            <label className="mt-1 flex flex-col gap-1.5 text-[13px] font-medium">
              {reason.label}
              {!reason.required && <span className="-mt-1 text-[12px] font-normal text-ink-3">Optional</span>}
              <textarea className="min-h-20 w-full rounded-sm border border-line-strong p-2 text-sm font-normal focus:border-ink focus:outline-none" value={text} placeholder={reason.placeholder} onChange={(e) => setText(e.target.value)} maxLength={REASON_MAX} autoFocus />
              {/* the API keeps 255 characters: show how many are left once the box is getting full */}
              <span className={cx('-mt-1 self-end text-[12px] font-normal tabular', text.length >= REASON_MAX - 20 ? 'text-warn' : 'text-ink-3')} aria-hidden>
                {text.length}/{REASON_MAX}
              </span>
            </label>
          )}
        </>
      ) : null}
    </Dialog>
  );
}

export interface MenuItem {
  label: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  hidden?: boolean;
}

export function Menu({ items, trigger, label = 'More actions', align = 'end' }: { items: MenuItem[]; trigger?: ReactNode; label?: string; align?: 'start' | 'end' }) {
  const visible = items.filter((i) => !i.hidden);
  if (!visible.length) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        {trigger ?? (
          <IconButton label={label} size="sm">
            <MoreHorizontal className="size-4" />
          </IconButton>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={4} className="z-50 min-w-44 animate-pop-in rounded-md border border-line bg-card p-1 shadow-lg">
          {visible.map((it, i) => (
            <DropdownMenu.Item
              key={i}
              disabled={it.disabled}
              onSelect={it.onSelect}
              className={cx(
                'flex cursor-default items-center gap-2 rounded-sm px-2.5 py-2 text-sm outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:bg-muted',
                it.danger && 'text-danger',
              )}
            >
              {it.icon}
              {it.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
