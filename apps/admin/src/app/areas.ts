import {
  BarChart3,
  Boxes,
  ClipboardList,
  FileText,
  History,
  Home,
  LayoutDashboard,
  Megaphone,
  Ruler,
  Settings,
  ShoppingBag,
  Tag,
  Ticket,
  Truck,
  Users,
  UserCog,
  Gift,
  type LucideIcon,
} from 'lucide-react';
import type { Need } from '../auth/session.ts';

export interface AreaLink {
  to: string;
  label: string;
  icon: LucideIcon;
  need: Need;
  group: 'main' | 'catalogue' | 'marketing' | 'store' | 'owner';
}

/** One registry drives the sidebar, the command menu and route guards (plan section 6). */
export const AREA_LINKS: AreaLink[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, need: 'reports', group: 'main' },
  { to: '/orders', label: 'Orders', icon: ClipboardList, need: 'orders', group: 'main' },
  { to: '/customers', label: 'Customers', icon: Users, need: 'customers', group: 'main' },
  { to: '/products', label: 'Products', icon: ShoppingBag, need: 'products', group: 'catalogue' },
  { to: '/stock', label: 'Stock', icon: Boxes, need: 'products', group: 'catalogue' },
  { to: '/categories', label: 'Categories', icon: Boxes, need: 'catalog', group: 'catalogue' },
  { to: '/sizes', label: 'Sizes & charts', icon: Ruler, need: 'catalog', group: 'catalogue' },
  { to: '/promotions', label: 'Promotions', icon: Tag, need: 'promotions', group: 'marketing' },
  { to: '/codes', label: 'Promo codes', icon: Ticket, need: 'codes_loyalty', group: 'marketing' },
  { to: '/loyalty', label: 'Loyalty', icon: Gift, need: 'codes_loyalty', group: 'marketing' },
  { to: '/home-page', label: 'Home page', icon: Home, need: 'content', group: 'store' },
  { to: '/pages', label: 'Info pages', icon: FileText, need: 'content', group: 'store' },
  { to: '/delivery', label: 'Delivery', icon: Truck, need: 'delivery', group: 'store' },
  { to: '/reports', label: 'Reports', icon: BarChart3, need: 'reports', group: 'store' },
  { to: '/settings', label: 'Settings', icon: Settings, need: 'owner', group: 'owner' },
  { to: '/staff', label: 'Staff', icon: UserCog, need: 'owner', group: 'owner' },
  { to: '/activity', label: 'Activity log', icon: History, need: 'owner', group: 'owner' },
];

export const GROUP_LABEL: Record<AreaLink['group'], string | null> = {
  main: null,
  catalogue: 'Catalogue',
  marketing: 'Marketing',
  store: 'Store',
  owner: 'Owner',
};

export const MarketingIcon = Megaphone;
