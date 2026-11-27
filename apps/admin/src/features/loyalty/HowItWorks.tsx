import { Gift, Megaphone, Ticket } from 'lucide-react';
import { Link } from 'react-router';

/** The three ways to give a discount code, side by side, so it is clear which to use. */
export function HowItWorks({ here }: { here?: 'codes' | 'loyalty' }) {
  const items: { icon: typeof Gift; title: string; text: string; to: string | null; link: string | null }[] = [
    { icon: Ticket, title: 'Promo codes', text: 'A code you make by hand: one shared code anyone can type (like SUMMER20), or a personal code for one phone number.', to: here === 'codes' ? null : '/codes', link: 'Open promo codes' },
    { icon: Gift, title: 'Loyalty rules', text: 'Automatic. When an order is delivered, the customer earns a personal code (after every order, or on their 3rd, 5th…).', to: here === 'loyalty' ? null : '/loyalty', link: 'Open loyalty' },
    { icon: Megaphone, title: 'Campaigns', text: 'A one-off gift to many customers at once: everyone, your best ones, or the ones who stopped ordering. Emailed automatically.', to: here === 'loyalty' ? null : '/loyalty', link: 'Start a campaign' },
  ];
  return (
    <div className="mb-4 grid gap-3 md:grid-cols-3">
      {items.map((i) => (
        <div key={i.title} className="flex gap-3 rounded-md border border-line bg-card p-4">
          <i.icon className="mt-0.5 size-5 shrink-0 text-ink-2" strokeWidth={1.75} aria-hidden />
          <div>
            <p className="text-sm font-semibold">{i.title}</p>
            <p className="mt-0.5 text-[13px] text-ink-2">{i.text}</p>
            {i.to && (
              <Link to={i.to} className="mt-1 inline-block text-[13px] underline">
                {i.link}
              </Link>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
