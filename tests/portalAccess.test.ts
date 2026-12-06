/**
 * An access list that is never called is not an access control.
 *
 * WHAT WAS WRONG
 *
 * `App.tsx` carried three access helpers and called none of them:
 * `portalAllowedRoutes` (ten arrays naming 35 routes), `hasCRMAccess` and
 * `getGrantedAccess`. The line above them said why — *"DISABLED: CRM and route
 * restrictions for portals / This prevents the blinking/redirect loop when
 * switching roles"*. So the only route gates that ran were
 * `PortalAccessGuard`, covering exactly the ten `*-portal` pages, and a
 * hardcoded 23-entry `adminRoutes` list.
 *
 * Counted on 2026-12-05 against `pageMap`: 378 routes, 108 public, 23 refused
 * to non-staff, 10 portal-gated — leaving **242 openable by any signed-in
 * account**, `payroll`, `customers`, `lead-crm`, `invoices`,
 * `purchase-orders`, `pipeline`, `master-schedule` and `work-board` among them.
 *
 * It was not a data leak. `/customers` requires `customerAdmin` and
 * `/time-tracking/employees` requires `requireAdmin`, so a portal account that
 * typed `/payroll` got the staff screen with nothing in it. That is still a
 * door that should not open.
 *
 * Eric, 2026-12-05: *"when someone signs up for a portal they only have access
 * to that portal and the add on options if they pay for it ... i dont want
 * people having access to things they are not suppose to."*
 *
 * WHAT THESE TESTS PIN
 *
 * The dangerous direction. A deny-list's failure mode is not "somebody got in"
 * — it is "a customer was shut out of their own receipt", so the central
 * assertion is that no staff-only route is a page a portal legitimately opens,
 * and that every portal home is reachable. The gate itself is read out of
 * `App.tsx` as text, the way `portalRouteGrants.test.ts` already does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PORTAL_ALLOWED_ROUTES, STAFF_ONLY_ROUTES, isStaffOnlyRoute,
  PORTAL_HOME, portalHomeFor, UNPLACED_HOME,
} from '../src/app/lib/portalAccess.ts';
import { OWNER_ONLY_ROUTES } from '../src/app/lib/adminAccess.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const routesSource = read('src/app/routes.tsx');
const pageMapKeys = new Set(
  [...routesSource.matchAll(/^\s{2}"([a-z0-9-]+)":/gm)].map(m => m[1]),
);

test('pageMap was parsed — a zero would pass everything below', () => {
  assert.ok(pageMapKeys.size > 300, `only found ${pageMapKeys.size}`);
});

/* ── the dangerous direction: never shut a portal out ────────────────────── */

test('no staff-only route is a page a portal legitimately opens', () => {
  const collisions: string[] = [];
  for (const [portal, routes] of Object.entries(PORTAL_ALLOWED_ROUTES)) {
    for (const route of routes) {
      if (isStaffOnlyRoute(route)) collisions.push(`${portal} needs ${route}`);
    }
  }
  assert.deepEqual(collisions, [], 'this would lock a portal account out');
});

/**
 * The near-misses, named one at a time.
 *
 * Each of these reads like a staff page and is not, so each is a mistake
 * somebody could make by adding one line to `STAFF_ONLY_ROUTES`. Asserted
 * individually so the failure says which door was shut.
 */
test('the pages that only look like ours stay open', () => {
  for (const [route, whose] of [
    ['crm', "a landlord's and a property manager's own"],
    ['materials-center', "a customer choosing products"],
    ['materials-hub', "the same"],
    ['service-scheduling', "a customer booking an appointment"],
    ['time-tracking', "an employee's own timesheet"],
    ['change-order-camera', "an employee on a job"],
    ['employee-mobile-app', "an employee's phone"],
    ['mobile-hub', "the same"],
    ['public-store', "anybody shopping"],
    ['order-tracking', "a shopper's own order"],
    ['order-history', "a shopper's own orders"],
    ['property-management-hub', "a property manager's own"],
    ['customer-quote-approval', "the customer approving a quote"],
    ['job-photos', "an employee adding photos from a job"],
  ] as [string, string][]) {
    assert.equal(isStaffOnlyRoute(route), false, `"${route}" is ${whose}`);
  }
});

test('a paid add-on is never staff-only — it is gated on the add-on instead', () => {
  /* The content centre, the bid room and the property studio are SOLD. Putting
     one here would refuse a subscriber who paid for it, and it would refuse a
     trialist, who holds every add-on by Eric's rule. `checkAddOn` is the gate
     for these; see tasks/subscription-entitlements-plan.md Part 2 item 4. */
  for (const route of ['bid-room', 'content-center', 'property-ai-studio', 'exchange']) {
    assert.equal(isStaffOnlyRoute(route), false, `"${route}" is bought, not staff-only`);
  }
});

test('every portal home is reachable, or the refusal would loop', () => {
  for (const [portal, home] of Object.entries(PORTAL_HOME)) {
    assert.ok(pageMapKeys.has(home), `${portal} home "${home}" is not a page`);
    assert.equal(isStaffOnlyRoute(home), false, `${portal} home is refused to ${portal}`);
  }
  assert.ok(pageMapKeys.has(UNPLACED_HOME));
  assert.equal(isStaffOnlyRoute(UNPLACED_HOME), false);
});

test('an account we cannot place still has somewhere to go', () => {
  assert.equal(portalHomeFor('nonsense'), UNPLACED_HOME);
  assert.equal(portalHomeFor(''), UNPLACED_HOME);
  assert.equal(portalHomeFor('CUSTOMER'), 'customer-portal-app');
});

/* ── the list itself ─────────────────────────────────────────────────────── */

test('every staff-only route is a page that exists', () => {
  for (const route of STAFF_ONLY_ROUTES) {
    assert.ok(pageMapKeys.has(route), `staff-only "${route}" is not in pageMap`);
  }
});

test('every route the old adminRoutes list refused is still refused', () => {
  /* The 23 it held. Dropping one while replacing the gate would hand an
     owner's screen back to every signed-in account. */
  for (const route of [
    'unified-dashboard', 'owners-dashboard', 'product-catalog', 'catalog-pricing',
    'master-admin-dashboard', 'admin-dashboard', 'admin-advanced-dashboard',
    'company-setup', 'company-recovery', 'company-data-restoration',
    'user-management-hub', 'subscription-hub', 'cohort-management',
    'pricing-and-packages', 'job-tracking-hub', 'job-financial-tracker',
    'investment-management', 'module-manager', 'settings', 'admin-alerts',
    'phoenix', 'phoenix-ai', 'phoenix-prototype',
  ]) {
    assert.ok(isStaffOnlyRoute(route), `"${route}" used to be refused and is not now`);
  }
});

test("the owner's own routes are staff-only too, or the narrower gate is the only one", () => {
  /* `OWNER_ONLY_ROUTES` refuses an ADMIN. It only runs for staff, so anything
     in it that is not also staff-only would be open to a portal account while
     being closed to an administrator — exactly backwards. */
  const backwards = [...OWNER_ONLY_ROUTES].filter(r => !isStaffOnlyRoute(r));
  assert.deepEqual(backwards, [],
    'these are closed to admins but open to portal accounts');
});

test('the named business pages are actually closed', () => {
  for (const route of [
    'payroll', 'customers', 'lead-crm', 'invoices', 'purchase-orders',
    'pipeline', 'master-schedule', 'work-board', 'hr-employee-hub',
    'quote-prep', 'estimates', 'order-manager', 'materials-database',
  ]) {
    assert.ok(isStaffOnlyRoute(route), `"${route}" is still open to anybody`);
  }
});

/* ── the gate, in App.tsx ────────────────────────────────────────────────── */

test('App.tsx calls the gate instead of carrying its own copy', () => {
  const app = read('src/app/App.tsx');
  assert.match(app, /import \{ isStaffOnlyRoute, portalHomeFor \} from ".\/lib\/portalAccess"/);
  assert.match(app, /if \(isStaffOnlyRoute\(currentPath\)\) \{/);
  assert.match(app, /window\.location\.href = `\/\$\{portalHomeFor\(accountType\)\}`/);
});

test('the three helpers that were never called are gone, not left beside it', () => {
  const app = read('src/app/App.tsx');
  for (const dead of ['const hasCRMAccess', 'const getGrantedAccess', 'const portalAllowedRoutes']) {
    assert.ok(!app.includes(dead), `${dead} is back, and nothing calls it`);
  }
  /* And the line that explained why they were dead — as a live `//` comment.
     It is still quoted inside a block comment on purpose, because the reason
     the loop was real is worth keeping; what must not come back is the
     disabling itself. */
  assert.ok(
    !/^\s*\/\/.*DISABLED: CRM and route restrictions/m.test(app),
    'the portal route restrictions have been disabled again',
  );
  assert.ok(!app.includes('All portal access allowed'));
});

test('an executable reference to the old hardcoded list is gone', () => {
  const app = read('src/app/App.tsx');
  const code = app.split('\n').filter(l => !/^\s*(\*|\/\/|\/\*)/.test(l));
  assert.ok(
    !code.some(l => l.includes('adminRoutes')),
    'adminRoutes is being used again instead of STAFF_ONLY_ROUTES',
  );
});
