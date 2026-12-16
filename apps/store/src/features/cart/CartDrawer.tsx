import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { cartCount, useCart } from '../../data/cart.ts';
import { usePromoCode } from '../../data/code.ts';
import { useQuote } from '../../data/queries.ts';
import { Button, Icon } from '../../ui/kit.tsx';
import { Layer } from '../../ui/Layer.tsx';
import { savedPhone } from '../checkout/details.ts';
import { CartLines } from './CartLines.tsx';
import { quoteState } from './logic.ts';
import { CodeBox, FreeDeliveryHint, Totals } from './Summary.tsx';

window.__cartLoaded = true;

export default function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const lines = useCart();
  const code = usePromoCode();
  const navigate = useNavigate();
  // only while open: the drawer stays mounted after its first opening, and a closed drawer quoting
  // on every cart change doubled the checkout page's /cart/quote requests
  // the number saved at checkout, if any: a code tied to a phone is judged against it
  const phone = useMemo(() => (open ? savedPhone() : undefined), [open]);
  const q = useQuote(lines, { code, phone, enabled: open });
  const state = quoteState(q);
  const count = cartCount(lines);
  const blocked = !!q.data?.problems.length;
  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  return (
    <Layer open={open} onClose={onClose} side="right" label="Your cart">
      <div className="drw">
        <div className="drw-top">
          <p className="d4" tabIndex={-1} data-cart-title>
            Your cart {count > 0 && <span className="sup num">{count}</span>}
          </p>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close cart" data-autofocus>
            <Icon name="close" />
          </button>
        </div>
        <div className="drw-body">
          {lines.length ? (
            <CartLines lines={lines} q={q.data} onNavigate={onClose} />
          ) : (
            <div className="drw-empty">
              <Icon name="cart" />
              <p className="d4">Your cart is empty</p>
              <p className="muted">Find something you love, then come back here.</p>
              <Button variant="outline" onClick={() => go('/')}>
                Start shopping
              </Button>
            </div>
          )}
        </div>
        {lines.length > 0 && (
          <div className="drw-foot">
            <CodeBox q={q.data} loading={q.isFetching} phoneKnown={!!phone} />
            <FreeDeliveryHint q={q.data} />
            {state === 'error' ? (
              <div className="drw-err" role="alert">
                <p>We couldn’t update your total.</p>
                <Button variant="outline" size="sm" onClick={() => q.refetch()}>
                  Try again
                </Button>
              </div>
            ) : (
              <Totals q={q.data} loading={q.isFetching} showDelivery={false} />
            )}
            <Button size="lg" block disabled={blocked || !q.data} onClick={() => go('/checkout')}>
              {blocked ? 'Fix the items above' : 'Checkout'} {!blocked && <Icon name="arrow" className="arr" />}
            </Button>
            <p className="drw-note">
              <Icon name="cash" /> Cash on delivery · no account needed
            </p>
          </div>
        )}
      </div>
    </Layer>
  );
}
