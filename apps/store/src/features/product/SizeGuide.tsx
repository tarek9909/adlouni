import type { Product } from '../../data/types.ts';
import { Icon } from '../../ui/kit.tsx';
import { DrawerFrame, Layer } from '../../ui/Layer.tsx';

/** The size chart drawer, opened from the buy box's "Size guide" link (product page and Piece of the week). */
export function SizeGuide({ p, open, onClose }: { p: Product; open: boolean; onClose: () => void }) {
  const g = p.sizeGuide;
  if (!g) return null;
  return (
    <Layer open={open} onClose={onClose} side="right" label="Size guide">
      <DrawerFrame title="Size guide" onClose={onClose} closeLabel="Close size guide" bodyClass="sg">
        <p className="muted">
          {p.title} · {g.name}
        </p>
        <div className="sg-scroll">
          <table className="sg-t">
            <thead>
              <tr>
                <th>Size</th>
                {g.table.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.table.rows.map((r) => (
                <tr key={r.size}>
                  <th>{r.size}</th>
                  {r.values.map((v, i) => (
                    <td key={i} className="num">
                      {v || '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {g.notes && (
          <p className="sg-n">
            <Icon name="ruler" />
            <span>{g.notes}</span>
          </p>
        )}
      </DrawerFrame>
    </Layer>
  );
}
