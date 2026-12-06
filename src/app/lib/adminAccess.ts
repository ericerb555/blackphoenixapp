/**
 * WHAT AN ADMIN CAN REACH, IN ONE PLACE.
 *
 * Eric, 2026-12-05: *"we really need to clean up what the admin dash board is
 * an admin should have a employee dash board and then be able to access any
 * things the are allowed to from that spot ... they should have a button to
 * bring them to each section they have access to but the owner is the only one
 * with the role switcher."*
 *
 * ── Why this file exists ────────────────────────────────────────────────────
 *
 * Before it, "what an admin may reach" was asserted in three places that did
 * not agree:
 *
 *   - `App.tsx` folded `admin` into `isElevated` and returned with no further
 *     check, so an admin held the platform owner's route access — every page,
 *     by typing the path.
 *   - `AuthContext` set `isOwner` true for admins, so on the client an admin
 *     WAS the owner.
 *   - `rbac.ts` declared ten `admin.*` permissions that nothing ever read.
 *
 * Two lists live here instead, and both halves of the job come off them: the
 * gate in `App.tsx` refuses what is owner-only, and the launcher on the admin's
 * own dashboard is generated from the sections. One source, so the menu cannot
 * offer a button the gate will refuse — which is the failure that made the old
 * arrangement invisible.
 *
 * ── The line ────────────────────────────────────────────────────────────────
 *
 * An admin runs the business day: work, crews, customers, quotes, invoices,
 * materials. The owner keeps the things that define the business rather than
 * run it — who owns it, who may sign in, what anything costs, where the money
 * lands, and the platform's own settings.
 */

/**
 * NO IMPORTS, DELIBERATELY.
 *
 * This file is policy, and `tests/adminAccess.test.ts` imports it directly
 * under `node --test` to check it against `routes.tsx`. It held a
 * `lucide-react` import for per-section icons, which node cannot resolve —
 * and a list of who may open what has no business depending on an icon set
 * anyway. The icons live beside the buttons that draw them, in
 * `EmployeePortalView`.
 */

export interface AdminSection {
  /** Route key from `pageMap` in routes.tsx. */
  route: string;
  label: string;
  /** What they will find there, in a line. */
  description: string;
  group: AdminSectionGroup;
}

export type AdminSectionGroup =
  | 'Work & crews'
  | 'Customers'
  | 'Quotes & money'
  | 'Materials'
  | 'Team'
  | 'Attention';

/** The order the groups are laid out in, busiest first. */
export const ADMIN_SECTION_GROUPS: AdminSectionGroup[] = [
  'Attention', 'Work & crews', 'Customers', 'Quotes & money', 'Materials', 'Team',
];

/**
 * A button for each one, on the admin's dashboard.
 *
 * Every `route` here is a key in `pageMap`; `tests/adminAccess.test.ts` asserts
 * that, so a renamed route breaks the test rather than leaving a dead button on
 * the screen somebody presses.
 */
export const ADMIN_SECTIONS: AdminSection[] = [
  // ── Attention ────────────────────────────────────────────────────────────
  {
    route: 'admin-alerts', label: 'Admin alerts', group: 'Attention',
    description: 'Approved quotes waiting on a contract, new work requests, reviews, follow-ups',
  },
  {
    route: 'work-request-hub', label: 'Work requests', group: 'Attention',
    description: 'Everything that has come in, and what it is waiting on',
  },
  {
    route: 'messages', label: 'Messages', group: 'Attention',
    description: 'Conversations across every portal',
  },

  // ── Work & crews ─────────────────────────────────────────────────────────
  {
    route: 'work-board', label: 'Work board', group: 'Work & crews',
    description: 'The jobs in play and who is on them',
  },
  {
    route: 'master-schedule', label: 'Master schedule', group: 'Work & crews',
    description: 'Book crews against availability',
  },
  {
    route: 'admin-portal', label: 'Dispatch', group: 'Work & crews',
    description: 'Send a technician, and the customer-service and employee-support queues',
  },
  {
    route: 'job-tracking-hub', label: 'Job tracker', group: 'Work & crews',
    description: 'Hours, receipts and costs on a job as it runs',
  },
  {
    route: 'pipeline', label: 'Project pipeline', group: 'Work & crews',
    description: 'Every job from request to close',
  },
  {
    route: 'service-scheduling', label: 'Appointments', group: 'Work & crews',
    description: 'Site visits and service calls customers have booked',
  },

  // ── Customers ────────────────────────────────────────────────────────────
  {
    route: 'customers', label: 'Customers', group: 'Customers',
    description: 'The customer records and their history',
  },
  {
    route: 'unified-crm', label: 'CRM', group: 'Customers',
    description: 'Leads, follow-ups and where each one stands',
  },
  {
    route: 'reviews', label: 'Reviews', group: 'Customers',
    description: 'What customers have said, and anything awaiting a reply',
  },
  {
    route: 'portal-management', label: 'Portals', group: 'Customers',
    description: 'The portal accounts, and who holds which',
  },

  // ── Quotes & money ───────────────────────────────────────────────────────
  {
    route: 'quote-prep', label: 'Quotes', group: 'Quotes & money',
    description: 'Build, price and send a quote',
  },
  {
    route: 'estimates', label: 'Estimates', group: 'Quotes & money',
    description: 'Estimates raised and what became of them',
  },
  {
    route: 'invoices', label: 'Invoices', group: 'Quotes & money',
    description: 'Raise an invoice, record a payment',
  },
  {
    route: 'purchase-orders', label: 'Purchase orders', group: 'Quotes & money',
    description: 'What we are buying for a job, at vendor cost',
  },
  {
    route: 'job-financial-tracker', label: 'Job costs', group: 'Quotes & money',
    description: 'Committed against actual, per job',
  },

  // ── Materials ────────────────────────────────────────────────────────────
  {
    route: 'materials-center', label: 'Materials', group: 'Materials',
    description: 'Vendor catalogues and product selection',
  },
  {
    route: 'supplier-management-hub', label: 'Suppliers', group: 'Materials',
    description: 'The vendors we buy from and what they charge',
  },
  {
    route: 'pricing-settings', label: 'Labour & rates', group: 'Materials',
    description: 'Labour rates and task hours the quotes price from',
  },

  // ── Team ─────────────────────────────────────────────────────────────────
  {
    route: 'hr-employee-hub', label: 'Employees', group: 'Team',
    description: 'The team, their rates, and their hours',
  },
  {
    route: 'time-tracking', label: 'Timesheets', group: 'Team',
    description: 'Shifts clocked, and what payroll will accept',
  },
];

/**
 * THE OWNER'S OWN, AND NOBODY ELSE'S.
 *
 * Not a tidier version of the admin list — a different question. These are the
 * routes that decide what the business IS: who owns it, who may sign in and
 * with what, what anything costs, where the money lands, and the platform's
 * settings. An admin asking for one is sent to their own dashboard.
 *
 * `admin-advanced-dashboard` is here on purpose. It is one of the four aliases
 * that all rendered `OwnersDashboard`, which is how an admin ended up holding
 * refunds and access control in the first place.
 */
export const OWNER_ONLY_ROUTES = new Set<string>([
  // The owner's own control centre, and its aliases
  'owners-dashboard',
  'owners-portal-v2',
  'admin-advanced-dashboard',
  'master-admin-dashboard',
  'settings',
  'portal-global-settings',

  // Who may sign in, and with what
  'user-management',
  'user-management-hub',
  'user-management-admin',
  'role-management',
  'module-manager',
  'module-access-control',
  'portal-access',
  'portal-creation',

  // Who owns the business
  'company-setup',
  'company-profile',
  'company-recovery',
  'company-data-restoration',
  'check-my-companies',

  // What anything costs
  'cohort-management',
  'pricing-and-packages',
  'plans',
  'subscription-hub',
  'discount-grants',

  // Where the money lands, and money that leaves
  'bank-accounts',
  'stripe-connect',
  'company-payment-routing',
  'refunds',
  'financial-reconciliation',
  'unified-payment-center',
  'payment-center',

  // The platform's own brain, and the investor book
  'phoenix',
  'phoenix-ai',
  'phoenix-prototype',
  'investment-management',
  'marketplace-admin',
]);

/** True when only the platform owner may open this route. */
export function isOwnerOnlyRoute(route: string): boolean {
  return OWNER_ONLY_ROUTES.has(route);
}

/** Where an admin goes when they are refused an owner-only route, or sign in. */
export const ADMIN_HOME = 'employee-portal';
