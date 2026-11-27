import { useNavigate } from 'react-router';
import { cartCount, useCart } from '../../data/cart.ts';
import { usePromoCode } from '../../data/code.ts';
import { useQuote } from '../../data/queries.ts';
import { Drawer } from '../../ui/Drawer.tsx';
import { Button, Icon } from '../../ui/kit.tsx';
import { CartLines } from './CartLines.tsx';
import { CodeBox, Totals } from './Summary.tsx';

window.__cartLoaded = true;

export default function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const lines = useCart();
  const code = usePromoCode();
  const navigate = useNavigate();
  // only while open: the drawer stays mounted after its first opening, and a closed drawer quoting
  // on every cart change doubled the checkout page's /cart/quote requests
  const q = useQuote(lines, { code, enabled: open });
  const count = cartCount(lines);
  const blocked = !!q.data?.problems.length;
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={`Your cart${count ? ` (${count})` : ''}`}
      footer={
        lines.length > 0 ? (
          <div className="space-y-4">
            <CodeBox q={q.data} loading={q.isFetching} />
            <Totals q={q.data} loading={q.isFetching} showDelivery={false} />
            <Button
              size="lg"
              className="w-full"
              disabled={blocked || !q.data}
              onClick={() => {
                onClose();
                navigate('/checkout');
              }}
            >
              {blocked ? 'Fix the items above' : 'Checkout'}
            </Button>
          </div>
        ) : undefined
      }
    >
      {lines.length ? (
        <div className="px-5">
          <CartLines lines={lines} q={q.data} />
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 px-6 py-20 text-center">
          <Icon name="bag" className="size-10 text-ink-3" />
          <p className="font-display text-xl">Your cart is empty</p>
          <p className="text-sm text-ink-2">Find something you love, then come back here.</p>
          <Button
            variant="outline"
            onClick={() => {
              onClose();
              navigate('/shop');
            }}
          >
            Start shopping
          </Button>
        </div>
      )}
    </Drawer>
  );
}
