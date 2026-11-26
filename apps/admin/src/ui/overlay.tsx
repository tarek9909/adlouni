import { Dialog as RDialog, DropdownMenu } from 'radix-ui';
import { MoreHorizontal, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../lib/format.ts';
import { Button, IconButton } from './button.tsx';

/**
 * Dialog: centred on desktop, a bottom sheet on phones. Radix handles focus trap,
 * Escape, scroll lock and aria wiring.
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
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/40" />
        <RDialog.Content
          className={cx(
            'fixed z-50 flex max-h-[92dvh] w-full flex-col bg-card shadow-xl focus:outline-none',
            'inset-x-0 bottom-0 animate-pop-in rounded-t-md sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-md',
            size === 'sm' ? 'sm:max-w-md' : size === 'md' ? 'sm:max-w-lg' : 'sm:max-w-3xl',
          )}
          aria-describedby={description ? undefined : undefined}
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
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

/** Right-hand drawer (full screen on phones) */
export function Drawer({ open, onOpenChange, title, children, footer, width = 'max-w-xl' }: { open: boolean; onOpenChange: (v: boolean) => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 animate-fade-in bg-black/40" />
        <RDialog.Content className={cx('fixed inset-y-0 right-0 z-50 flex w-full animate-slide-in flex-col bg-card shadow-xl focus:outline-none', width)}>
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
            <RDialog.Title className="text-base font-semibold">{title}</RDialog.Title>
            <RDialog.Description className="sr-only">{typeof title === 'string' ? title : 'Panel'}</RDialog.Description>
            <RDialog.Close asChild>
              <IconButton label="Close" size="sm">
                <X className="size-4" />
              </IconButton>
            </RDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">{footer}</div>}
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
            Cancel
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
      {children}
      {reason && (
        <label className="mt-1 flex flex-col gap-1.5 text-[13px] font-medium">
          {reason.label}
          {!reason.required && <span className="-mt-1 text-[12px] font-normal text-ink-3">Optional</span>}
          <textarea className="min-h-20 w-full rounded-sm border border-line-strong p-2 text-sm font-normal focus:border-ink focus:outline-none" value={text} placeholder={reason.placeholder} onChange={(e) => setText(e.target.value)} maxLength={500} autoFocus />
        </label>
      )}
      {!children && !reason && <span className="sr-only">Confirm</span>}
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
