/**
 * WHICH PAGES A PORTAL ACCOUNT MAY OPEN.
 *
 * Eric, 2026-12-05: *"when someone signs up for a portal they only have access
 * to that portal and the add on options if they pay for it ... i dont want
 * people having access to things they are not suppose to."*
 *
 * ── What was actually wrong ─────────────────────────────────────────────────
 *
 * `App.tsx` carried THREE access helpers that were never called once:
 * `portalAllowedRoutes` (the per-portal map below), `hasCRMAccess` and
 * `getGrantedAccess`. Above them sat the line that explains it:
 *
 *     // DISABLED: CRM and route restrictions for portals
 *     // This prevents the blinking/redirect loop when switching roles
 *
 * `PortalAccessGuard` covers exactly the ten `*-portal` pages, and the
 * `adminRoutes` gate covered 23 more. That left **242 of 378 routes openable by
 * any signed-in account** — `payroll`, `customers`, `lead-crm`, `invoices`,
 * `purchase-orders`, `pipeline`, `master-schedule`, `work-board`.
 *
 * What it was NOT: a data leak. Those pages' endpoints have their own guards —
 * `/customers` requires `customerAdmin`, `/time-tracking/employees` requires
 * `requireAdmin` — and answer 403 to a portal account. So what a tenant who
 * typed `/payroll` actually got was the staff payroll screen with no data in
 * it. Bad, and not the same thing as reading somebody's wages.
 *
 * ── Why this is a deny-list and not the allow-list that was there ───────────
 *
 * Because the allow-list was stale, and switching a stale allow-list on is how
 * you lock real customers out. Those ten arrays name 35 routes between them and
 * omit `payment-complete`, `notification-settings`, `my-account` and every
 * policy page — all of which a customer legitimately opens today. A strict
 * allow-list over 378 routes needs every one of those found first, and getting
 * it wrong shuts a paying account out of its own receipt.
 *
 * `STAFF_ONLY_ROUTES` instead names the pages that run the BUSINESS, which is
 * the half that can be enumerated confidently and the half Eric is asking
 * about. `PORTAL_ALLOWED_ROUTES` is kept — no longer dead — as the proof the
 * two never collide: `tests/portalAccess.test.ts` asserts no portal's own list
 * contains a staff-only route, so this file cannot shut a door a portal needs.
 *
 * ── What this file is not ───────────────────────────────────────────────────
 *
 * Not the add-on gate. A paid extra — the content centre, the bid room, the
 * property reports — is not staff-only; it is bought, and whether it is held
 * right now is `holdsAddOn`/`checkAddOn` on the server, resolved against the
 * trial clock. See `tasks/subscription-entitlements-plan.md` Part 2, item 4.
 *
 * Not the real gate either, in the end: a check the browser runs is a check the
 * browser can be told to skip, and every endpoint keeps its own guard. This
 * stops somebody wandering in; the server is what refuses them.
 */

/* The `.ts` is required, not a slip: `tests/portalAccess.test.ts` loads this
   module under `node --test`, which resolves no extensions. `tsconfig` sets
   `allowImportingTsExtensions`, and `deckAnnotations.ts` in this folder already
   imports the same way. */
import { OWNER_ONLY_ROUTES } from './adminAccess.ts';

/**
 * The pages each portal type legitimately opens, beyond the public routes.
 *
 * Moved here verbatim from `App.tsx`, where it sat unused. It is deliberately
 * NOT the gate — see the header. It is the list a staff-only route is checked
 * against, which is the job it can actually do correctly while incomplete.
 */
export const PORTAL_ALLOWED_ROUTES: Record<string, string[]> = {
  customer: [
    'customer-portal-app', 'customer-app', 'customer-portal',
    'materials-center', 'materials-hub', 'public-store', 'order-tracking',
    'customer-quote-approval',
  ],
  investor: ['investor-portal', 'investor-app', 'public-store', 'order-tracking'],
  advertiser: ['advertiser-portal', 'advertiser-app', 'public-store', 'order-tracking'],
  vendor: ['vendor-portal', 'public-store', 'order-tracking', 'materials-center'],
  subcontractor: [
    'subcontractor-portal', 'public-store', 'order-tracking',
    'materials-center', 'service-scheduling',
  ],
  employee: [
    'employee-portal', 'employee-mobile-app', 'mobile-hub',
    'service-scheduling', 'time-tracking', 'change-order-camera',
  ],
  property_manager: [
    'property-management-hub', 'crm', 'service-scheduling',
    'materials-center', 'public-store', 'order-tracking',
  ],
  condo_manager: [
    'condo-manager-portal', 'property-management-hub', 'crm',
    'service-scheduling', 'materials-center', 'public-store', 'order-tracking',
  ],
  landlord: [
    'landlord-portal', 'property-management-hub', 'crm',
    'service-scheduling', 'materials-center', 'public-store', 'order-tracking',
  ],
  condo_association: ['condo-association-portal', 'public-store', 'order-tracking'],
};

/**
 * THE PAGES THAT RUN THE BUSINESS. Staff only — never a portal account.
 *
 * Every entry here is a screen for somebody who works at Black Phoenix. The
 * test asserts none of them appears in any portal's own list above, so adding
 * one cannot quietly take a page away from a customer.
 *
 * NOTE WHAT IS DELIBERATELY ABSENT, because each near-miss is a real decision:
 *
 *   crm                 a landlord and a property manager both hold their own
 *                       CRM — it is in three portals' lists above
 *   materials-center    customers choose products from vendor catalogues; the
 *                       hub is theirs, `materials-database` and the
 *                       procurement screens behind it are ours
 *   service-scheduling  the page a customer books an appointment on
 *   time-tracking       an employee's own timesheet
 *   order-history       a shopper's own orders; `order-manager` is ours
 *   job-photos          an employee adds photos from a job
 *   bid-room            bought, not staff — gate it on the add-on instead
 *   content-center      the same; it is sold as an add-on
 *   property-ai-studio  the same, and the property reports with it
 */
const STAFF_PAGES: string[] = [
  // Customers and the people pipeline
  'customers', 'customer-management', 'customer-management-hub',
  'customer-docs', 'customer-documents',
  'lead-crm', 'leads', 'email-lead-gen', 'unified-crm',

  // Money out and money in
  'invoice', 'invoices', 'invoices-new', 'enterprise-invoicing',
  'estimates', 'quote-prep', 'quote-response-hub',
  'quote-to-contract-workflow', 'enterprise-quote-workflow',
  'purchase-orders', 'order-manager',

  // The work itself
  'work-board', 'work-request-hub', 'work-request-intake',
  'work-request-tracking', 'work-request-form-editor',
  'work-order-management', 'work-order-completion-reports',
  'completion-reports',
  'pipeline', 'project-pipeline', 'unified-project-pipeline',
  'job-center', 'jobs', 'job-tracking-hub', 'job-financial-tracker',
  'master-schedule', 'master-scheduling', 'scheduling-board',
  'unified-calendar',

  // The team
  'payroll', 'hr-employee-hub', 'employee-management', 'enterprise-hr',

  // What we buy, and what we pay for it
  'materials-database', 'materials-estimating-hub', 'materials-procurement-hub',
  'material-estimating', 'supplier-management-hub', 'pricing-settings',
  'labor-rates-config', 'labor-hours-config',

  // Ours to moderate
  'exchange-claim-review', 'exchange-deal-review', 'exchange-logo-review',
  'application-submissions', 'marketplace-admin',

  // Everything the old `adminRoutes` list already refused, kept so this
  // replaces that gate rather than sitting beside it.
  'unified-dashboard', 'owners-dashboard', 'product-catalog', 'catalog-pricing',
  'master-admin-dashboard', 'admin-dashboard', 'admin-advanced-dashboard',
  'company-setup', 'company-recovery', 'company-data-restoration',
  'user-management-hub', 'subscription-hub', 'cohort-management',
  'pricing-and-packages', 'investment-management', 'module-manager',
  'settings', 'admin-alerts', 'phoenix', 'phoenix-ai', 'phoenix-prototype',
];

/**
 * Staff pages, plus every owner-only route — by construction, not by hand.
 *
 * The union matters, and the test found out why. `OWNER_ONLY_ROUTES` is the
 * list that refuses an ADMINISTRATOR, and that check only ever runs for staff.
 * So nineteen of its entries — `refunds`, `bank-accounts`, `stripe-connect`,
 * `role-management`, `financial-reconciliation`, `payment-center`,
 * `discount-grants` among them — were closed to our own administrators while
 * standing open to any signed-in customer. Exactly backwards, and invisible for
 * as long as the two lists were copied rather than composed.
 *
 * Composed, an owner-only route can never again be more open to a stranger
 * than it is to an admin.
 */
export const STAFF_ONLY_ROUTES = new Set<string>([
  ...STAFF_PAGES,
  ...OWNER_ONLY_ROUTES,
]);

/** True when only somebody who works here may open this page. */
export function isStaffOnlyRoute(route: string): boolean {
  return STAFF_ONLY_ROUTES.has(route);
}

/**
 * Where to send a portal account that asked for a page it may not have.
 *
 * Their own portal, and never a staff route — the old gate sent everybody to
 * `/directory-landing-page` because every dashboard it might have chosen was
 * itself refused, which would have looped. With a portal home to aim at, a
 * signed-in customer no longer gets put out on the front step.
 */
export const PORTAL_HOME: Record<string, string> = {
  customer: 'customer-portal-app',
  investor: 'investor-portal',
  advertiser: 'advertiser-portal',
  vendor: 'vendor-portal',
  subcontractor: 'subcontractor-portal',
  employee: 'employee-portal',
  property_manager: 'property-management-hub',
  condo_manager: 'condo-manager-portal',
  landlord: 'landlord-portal',
  tenant: 'tenant-portal',
  condo_association: 'condo-association-portal',
  territory_owner: 'territory-portal',
  territory: 'territory-portal',
};

/** The one destination that is never refused, for an account we cannot place. */
export const UNPLACED_HOME = 'directory-landing-page';

export function portalHomeFor(accountType: string): string {
  return PORTAL_HOME[String(accountType || '').toLowerCase()] || UNPLACED_HOME;
}
