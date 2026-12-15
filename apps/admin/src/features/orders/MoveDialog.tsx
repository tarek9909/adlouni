import { Truck } from 'lucide-react';
import { useState } from 'react';
import { useAction } from '../../data/actions.ts';
import { money } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { TextField } from '../../ui/fields.tsx';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';
import { changeOrderStatus } from './actions.ts';
import type { Status } from './types.ts';

export const MOVE_LABEL: Partial<Record<Status, string>> = {
  confirmed: 'Confirm',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
  refused: 'Mark refused',
};

export type MoveResult = Awaited<ReturnType<typeof changeOrderStatus.run>>;

/**
 * The popup for moving one order to another status: a reason for cancelled and refused,
 * optional courier details for shipped, a check for confirmed and delivered.
 * Used by the order page and the orders board.
 */
export function MoveDialog({
  order,
  to,
  etag,
  onClose,
  onDone,
}: {
  order: { id: number; number: string; total_cents: number };
  to: Status | null;
  etag?: string | null;
  onClose: () => void;
  onDone?: (r: MoveResult) => void;
}) {
  const status = useAction(changeOrderStatus);
  const [courier, setCourier] = useState({ name: '', note: '' });

  async function doMove(reason = '') {
    const r = await status.run(
      { id: order.id, number: order.number, to: to!, reason, courierName: courier.name, courierNote: courier.note, etag },
      // someone else moved or edited the order since this card was drawn: say so, refresh, close
      { staleMessage: 'This order changed. Refreshed.', onStale: onClose },
    );
    if (r) {
      setCourier({ name: '', note: '' });
      onClose();
      onDone?.(r);
    }
    return !!r;
  }

  return (
    <>
      <ConfirmDialog
        open={to === 'cancelled' || to === 'refused'}
        onOpenChange={(v) => !v && onClose()}
        title={to === 'cancelled' ? `Cancel ${order.number}?` : `Mark ${order.number} as refused?`}
        description={to === 'cancelled' ? 'Reserved stock goes back on sale and the promo code is given back.' : 'The customer refused the parcel. Stock goes back on hand and the refusal is counted on the customer.'}
        confirmLabel={to === 'cancelled' ? 'Cancel order' : 'Mark refused'}
        cancelLabel="Keep it"
        danger
        reason={{ label: 'Reason', required: true, placeholder: to === 'cancelled' ? 'e.g. customer asked to cancel' : 'e.g. not at home, refused to pay' }}
        onConfirm={(reason) => doMove(reason)}
      />
      <Dialog
        open={to === 'shipped'}
        onOpenChange={(v) => !v && onClose()}
        title={`Ship ${order.number}`}
        description="Stock is taken off hand now. Courier details are optional."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Not yet
            </Button>
            <Button icon={<Truck className="size-4" />} loading={status.pending} onClick={() => doMove()}>
              Mark shipped
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField label="Courier name" optional value={courier.name} maxLength={120} onChange={(e) => setCourier((c) => ({ ...c, name: e.target.value }))} />
          <TextField label="Courier note" optional value={courier.note} maxLength={255} onChange={(e) => setCourier((c) => ({ ...c, note: e.target.value }))} placeholder="Tracking number, driver phone…" />
        </div>
      </Dialog>
      <ConfirmDialog
        open={to === 'delivered' || to === 'confirmed'}
        onOpenChange={(v) => !v && onClose()}
        title={to === 'delivered' ? `Mark ${order.number} as delivered?` : `Confirm ${order.number}?`}
        description={to === 'delivered' ? `You collected ${money(order.total_cents)} in cash. Loyalty codes are issued now.` : 'The customer confirmed the order.'}
        confirmLabel={to === 'delivered' ? 'Mark delivered' : 'Confirm'}
        cancelLabel="Not yet"
        onConfirm={() => doMove()}
      />
    </>
  );
}
