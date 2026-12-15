import { ShieldAlert } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { ConfirmDialog } from '../../ui/overlay.tsx';
import { blockCustomer } from './actions.ts';
import type { MoveResult } from './MoveDialog.tsx';

/**
 * After an order is marked Refused, the reply says whether the customer reached the refusal limit
 * (`suggestBlock`). This hook offers to block them. The order page and the board both use it, so
 * a refusal from either place gets the same question.
 *
 *   const blockPrompt = useBlockPrompt();
 *   <MoveDialog onDone={blockPrompt.onMoved} />
 *   {blockPrompt.dialog}
 */
export function useBlockPrompt(): { onMoved: (r: MoveResult) => void; dialog: ReactNode } {
  const me = useStaff();
  const block = useAction(blockCustomer);
  const [who, setWho] = useState<{ id: number; name: string; refused: number | null } | null>(null);
  const onMoved = useCallback((r: MoveResult) => {
    if (r?.suggestBlock) setWho({ id: r.order.customer_id, name: r.order.name, refused: r.order.customer?.refused_count ?? null });
  }, []);
  const dialog = (
    <ConfirmDialog
      open={!!who && can(me, 'customers', 'edit')}
      onOpenChange={(v) => !v && setWho(null)}
      title={`Block ${who?.name ?? 'this customer'}?`}
      description={`This customer has refused ${who?.refused ?? 'several'} orders, which reaches the refusal limit. Blocked customers cannot order online.`}
      confirmLabel="Block customer"
      danger
      reason={{ label: 'Reason', required: true, placeholder: 'Refused several deliveries' }}
      onConfirm={(reason) => block.run({ id: who!.id, reason }).then(Boolean)}
    >
      <p className="mb-2 flex items-center gap-2 text-[13px] text-ink-2">
        <ShieldAlert className="size-4" /> You can unblock them later from Customers.
      </p>
    </ConfirmDialog>
  );
  return { onMoved, dialog };
}
