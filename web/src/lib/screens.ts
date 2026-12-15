import type { Role } from '@/lib/db';

// Each role's screens: the top navigation and the home page both read this.
export const SCREENS: Record<Role, { href: string; label: string; about: string }[]> = {
  requester: [{ href: '/requester', label: 'Purchase requisitions', about: 'Ask for goods and follow your department’s requests.' }],
  procurement: [{ href: '/procurement', label: 'Procurement', about: 'Approve requisitions, invite vendors, open bids and award orders.' }],
  warehouse: [{ href: '/warehouse', label: 'Goods receiving', about: 'Count what arrived against each purchase order.' }],
  finance: [
    { href: '/finance', label: 'Accounts payable', about: 'Upload invoices and decide the ones that don’t match.' },
    { href: '/finance/bank-changes', label: 'Bank change requests', about: 'Check and apply changes to vendor bank details.' },
  ],
  vendor: [
    { href: '/vendor', label: 'RFQ inbox', about: 'See invitations and send sealed quotations.' },
    { href: '/vendor/deliveries', label: 'Deliveries', about: 'Record a delivery challan for goods you sent.' },
    { href: '/vendor/invoices', label: 'Invoices and bank details', about: 'Send invoices and ask for bank detail changes.' },
  ],
};

// The purchase cycle, in order. `roles` = whose work each step is.
export const TRAIL: { title: string; about: string; roles: Role[] }[] = [
  { title: 'Request', about: 'A department asks for goods', roles: ['requester'] },
  { title: 'Quotes', about: 'Vendors send sealed bids', roles: ['procurement', 'vendor'] },
  { title: 'Order', about: 'The best bid becomes a purchase order', roles: ['procurement'] },
  { title: 'Delivery', about: 'The warehouse counts what arrived', roles: ['warehouse', 'vendor'] },
  { title: 'Invoice', about: 'Checked against the order and the delivery', roles: ['finance', 'vendor'] },
];
