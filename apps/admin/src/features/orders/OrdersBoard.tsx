import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useCursorList } from '../../data/lists.ts';
import { qk } from '../../data/keys.ts';
import { cx, money, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Skeleton, StatusBadge } from '../../ui/layout.tsx';
import { Menu } from '../../ui/overlay.tsx';
import { useBlockPrompt } from './BlockPrompt.tsx';
import { MOVE_LABEL, MoveDialog } from './MoveDialog.tsx';
import { etagOfRow, TRANSITIONS, type OrderRow, type Status } from './types.ts';

type ColumnId = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'closed';
const COLUMNS: { id: ColumnId; label: string; statuses: Status[]; hint: string }[] = [
  { id: 'new', label: 'New', statuses: ['new'], hint: 'Call or message to confirm' },
  { id: 'confirmed', label: 'Confirmed', statuses: ['confirmed'], hint: 'Pack and hand to the courier' },
  { id: 'shipped', label: 'Shipped', statuses: ['shipped'], hint: 'With the courier' },
  { id: 'delivered', label: 'Delivered', statuses: ['delivered'], hint: 'Cash collected' },
  { id: 'closed', label: 'Closed', statuses: ['cancelled', 'refused', 'returned'], hint: 'Cancelled, refused or returned' },
];

/** Which status an order moves to when dropped on a column, or null when that drop is not allowed. */
function targetStatus(from: Status, column: ColumnId): Status | null {
  const allowed = TRANSITIONS[from];
  if (column === 'closed') return allowed.find((s) => s === 'cancelled' || s === 'refused') ?? null;
  const to = column as Status;
  return to !== from && allowed.includes(to) ? to : null;
}

/**
 * Orders as a board, one column per stage. Dragging a card only lights up the columns the
 * order can move to; each card also has a "Move to" menu (keyboard, screen readers, phones).
 */
export function OrdersBoard({ query, canEdit, counts }: { query: { q?: string; from?: string }; canEdit: boolean; counts?: Partial<Record<Status, number>> }) {
  const [dragging, setDragging] = useState<OrderRow | null>(null);
  const [move, setMove] = useState<{ order: OrderRow; to: Status } | null>(null);
  const blockPrompt = useBlockPrompt();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  function onDragStart(e: DragStartEvent) {
    setDragging((e.active.data.current?.order as OrderRow | undefined) ?? null);
  }
  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const order = e.active.data.current?.order as OrderRow | undefined;
    const column = e.over?.id as ColumnId | undefined;
    if (!order || !column) return;
    const to = targetStatus(order.status, column);
    if (to) setMove({ order, to });
    else if (!COLUMNS.find((c) => c.id === column)?.statuses.includes(order.status)) toast.error(`A ${order.status} order cannot move there.`);
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)} autoScroll>
      <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {COLUMNS.map((c) => (
          <Column
            key={c.id}
            column={c}
            query={query}
            count={counts ? c.statuses.reduce((a, s) => a + (counts[s] ?? 0), 0) : undefined}
            dropState={dragging ? (targetStatus(dragging.status, c.id) ? 'allowed' : c.statuses.includes(dragging.status) ? 'home' : 'blocked') : null}
            canEdit={canEdit}
            onMove={(order, to) => setMove({ order, to })}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{dragging && <Card order={dragging} overlay />}</DragOverlay>
      {move && (
        <MoveDialog
          order={move.order}
          to={move.to}
          etag={etagOfRow(move.order.updated_at)}
          onClose={() => setMove(null)}
          onDone={(r) => {
            if (r.issuedCodes.length) toast.info(`${r.issuedCodes.length} loyalty ${r.issuedCodes.length === 1 ? 'code' : 'codes'} issued. Open the order to send them.`);
            blockPrompt.onMoved(r);
          }}
        />
      )}
      {blockPrompt.dialog}
    </DndContext>
  );
}

function Column({
  column,
  query,
  count,
  dropState,
  canEdit,
  onMove,
}: {
  column: (typeof COLUMNS)[number];
  query: { q?: string; from?: string };
  count?: number;
  dropState: 'allowed' | 'blocked' | 'home' | null;
  canEdit: boolean;
  onMove: (o: OrderRow, to: Status) => void;
}) {
  const q = { ...query, status: column.statuses.join(','), limit: 20 };
  const list = useCursorList<OrderRow>(qk.orders.list(q), '/orders', q, { staleTime: 15_000, refetchInterval: 30_000 });
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: !canEdit });
  return (
    <section
      ref={setNodeRef}
      aria-label={`${column.label} orders`}
      className={cx(
        'flex w-[82vw] max-w-[300px] min-w-[240px] shrink-0 snap-start flex-col rounded-md border bg-muted/50 transition-colors sm:w-[272px] xl:w-auto xl:max-w-none xl:min-w-[200px] xl:flex-1',
        dropState === 'allowed' ? (isOver ? 'border-ink bg-card' : 'border-dashed border-ink-3') : 'border-line',
        dropState === 'blocked' && 'opacity-45',
      )}
    >
      <header className="flex items-baseline justify-between gap-2 px-3 pt-3 pb-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">
            {column.label} {count !== undefined && !query.q && !query.from && <span className="ml-1 font-normal text-ink-3 tabular">{count}</span>}
          </h2>
          <p className="truncate text-[12px] text-ink-3">{column.hint}</p>
        </div>
      </header>
      <div className="flex min-h-24 flex-col gap-2 px-2 pb-2">
        {list.loading ? (
          Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-24" />)
        ) : list.error ? (
          <p className="px-1 py-4 text-[13px] text-danger">Could not load. <button className="underline" onClick={() => list.refetch()}>Try again</button></p>
        ) : !list.rows?.length ? (
          <p className="px-1 py-6 text-center text-[13px] text-ink-3">{dropState === 'allowed' ? 'Drop here' : 'Nothing here'}</p>
        ) : (
          list.rows.map((o) => <DraggableCard key={o.id} order={o} canEdit={canEdit} onMove={onMove} />)
        )}
        {list.hasMore && (
          <Button variant="ghost" size="sm" loading={list.loadingMore} onClick={list.loadMore}>
            Show more
          </Button>
        )}
      </div>
    </section>
  );
}

function DraggableCard({ order, canEdit, onMove }: { order: OrderRow; canEdit: boolean; onMove: (o: OrderRow, to: Status) => void }) {
  const moves = TRANSITIONS[order.status].filter((s) => s !== 'returned');
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: order.id, data: { order }, disabled: !canEdit || !moves.length });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} role="group" aria-roledescription={canEdit && moves.length ? 'draggable order' : undefined} className={cx('touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-sm', isDragging && 'opacity-30')}>
      <Card
        order={order}
        menu={
          canEdit && moves.length ? (
            <Menu label={`Move ${order.number}`} items={moves.map((to) => ({ label: MOVE_LABEL[to] ?? to, danger: to === 'cancelled' || to === 'refused', onSelect: () => onMove(order, to) }))} />
          ) : undefined
        }
      />
    </div>
  );
}

function Card({ order, menu, overlay }: { order: OrderRow; menu?: React.ReactNode; overlay?: boolean }) {
  return (
    <article className={cx('rounded-sm border border-line bg-card p-3 text-left', overlay ? 'w-[260px] rotate-1 shadow-xl' : 'hover:border-line-strong', !overlay && 'cursor-grab active:cursor-grabbing')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/orders/${order.id}`} className="font-semibold hover:underline" onPointerDown={(e) => e.stopPropagation()}>
            {order.number}
          </Link>
          <p className="truncate text-[13px] text-ink-2">{order.name}</p>
        </div>
        <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {order.status !== 'new' && order.status !== 'confirmed' && order.status !== 'shipped' && order.status !== 'delivered' && <StatusBadge status={order.status} />}
          {menu}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1.5">
        {order.thumbs.length ? (
          order.thumbs.map((src) => <img key={src} src={src} alt="" loading="lazy" className="size-11 rounded-xs border border-line object-cover" draggable={false} />)
        ) : (
          <span className="flex size-11 items-center justify-center rounded-xs border border-line text-ink-3">
            <ImageOff className="size-4" aria-hidden />
          </span>
        )}
        {order.item_count > order.thumbs.length && order.thumbs.length > 0 && <span className="text-[12px] text-ink-3">+{order.item_count - order.thumbs.length}</span>}
      </div>
      <div className="mt-2 flex items-center justify-between text-[13px]">
        <span className="font-medium tabular">{money(order.total_cents)}</span>
        <span className="text-ink-3">
          {order.item_count} {order.item_count === 1 ? 'item' : 'items'} · {relative(order.placed_at)}
        </span>
      </div>
    </article>
  );
}
