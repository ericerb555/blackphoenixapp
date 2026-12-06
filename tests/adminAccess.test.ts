/**
 * A launcher that offers what the gate refuses is worse than no launcher.
 *
 * WHAT WAS WRONG
 *
 * "The admin dashboard" was the owner's dashboard. `Login.tsx` sent an
 * administrator to `owners-dashboard`; `routes.tsx` pointed four more keys at
 * the same page; `App.tsx` folded `admin` into `isElevated` and returned with
 * no further check; and `AuthContext` set `isOwner` true for admins, so on the
 * client an administrator simply WAS the platform owner. Companies, Team &
 * Access, access control, cohorts and pricing, refunds and bank accounts were
 * all one typed path away, and `OwnersDashboard` has no role check in it.
 *
 * Eric, 2026-12-05: *"an admin should have a employee dash board and then be
 * able to access any things the are allowed to from that spot ... they should
 * have a button to bring them to each section they have access to but the
 * owner is the only one with the role switcher."*
 *
 * WHAT THESE TESTS PIN
 *
 * One list, two consumers. `ADMIN_SECTIONS` draws the buttons on the admin's
 * dashboard and `OWNER_ONLY_ROUTES` is what the gate refuses, so the two must
 * never overlap and every route in either must be a page that exists. The
 * front-end halves — the gate's call, the role switcher's owner-only test, and
 * where sign-in sends an administrator — are read as text, the same way
 * `portalRouteGrants.test.ts` reads `App.tsx`, because they live inside React
 * components that cannot be imported under `node --test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_SECTIONS, ADMIN_SECTION_GROUPS, OWNER_ONLY_ROUTES, isOwnerOnlyRoute, ADMIN_HOME,
} from '../src/app/lib/adminAccess.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const routesSource = read('src/app/routes.tsx');
/** Every key in `pageMap`, as the route map actually spells them. */
const pageMapKeys = new Set(
  [...routesSource.matchAll(/^\s{2}"([a-z0-9-]+)":/gm)].map(m => m[1]),
);

/* ── the two lists ───────────────────────────────────────────────────────── */

test('pageMap was parsed at all — a zero here would pass every test below', () => {
  assert.ok(pageMapKeys.size > 200, `only found ${pageMapKeys.size} routes`);
  assert.ok(pageMapKeys.has('employee-portal'));
});

test('every admin section is a page that exists', () => {
  for (const section of ADMIN_SECTIONS) {
    assert.ok(
      pageMapKeys.has(section.route),
      `${section.label} points at "${section.route}", which is not in pageMap`,
    );
  }
});

test('every owner-only route is a page that exists', () => {
  for (const route of OWNER_ONLY_ROUTES) {
    assert.ok(pageMapKeys.has(route), `owner-only "${route}" is not in pageMap`);
  }
});

test('no section offers a button to a route the gate refuses', () => {
  const offered = ADMIN_SECTIONS.filter(s => isOwnerOnlyRoute(s.route));
  assert.deepEqual(offered, [], 'a button would bounce the admin straight back');
});

test('an admin section is never listed twice', () => {
  const routes = ADMIN_SECTIONS.map(s => s.route);
  assert.equal(new Set(routes).size, routes.length);
});

test('every section belongs to a group that gets laid out', () => {
  for (const section of ADMIN_SECTIONS) {
    assert.ok(
      ADMIN_SECTION_GROUPS.includes(section.group),
      `${section.label} is in group "${section.group}", which is never rendered`,
    );
  }
});

test('every group has at least one section, so no empty heading renders', () => {
  for (const group of ADMIN_SECTION_GROUPS) {
    assert.ok(
      ADMIN_SECTIONS.some(s => s.group === group),
      `group "${group}" has no sections`,
    );
  }
});

test("the admin's home is a real page, and it is the employee portal", () => {
  assert.equal(ADMIN_HOME, 'employee-portal');
  assert.ok(pageMapKeys.has(ADMIN_HOME));
});

/* ── what must be owner-only, named one by one ───────────────────────────── */

/**
 * The specific pages that made this worth doing. Asserted by name rather than
 * by counting the set, so deleting one from `OWNER_ONLY_ROUTES` fails here
 * instead of silently handing it back to every administrator.
 */
test('the owner keeps his control centre, access control, pricing and the money', () => {
  for (const route of [
    'owners-dashboard', 'admin-advanced-dashboard', 'master-admin-dashboard', 'settings',
    'user-management-hub', 'role-management', 'module-manager', 'portal-access',
    'company-setup', 'cohort-management', 'pricing-and-packages', 'subscription-hub',
    'bank-accounts', 'stripe-connect', 'refunds', 'financial-reconciliation',
  ]) {
    assert.ok(isOwnerOnlyRoute(route), `"${route}" is not owner-only`);
  }
});

test('an admin keeps the work, the customers and the day-to-day money', () => {
  const offered = new Set(ADMIN_SECTIONS.map(s => s.route));
  for (const route of [
    'admin-alerts', 'work-board', 'master-schedule', 'customers', 'invoices',
    'quote-prep', 'purchase-orders', 'hr-employee-hub',
  ]) {
    assert.ok(offered.has(route), `"${route}" is not offered to an admin`);
    assert.equal(isOwnerOnlyRoute(route), false);
  }
});

/* ── the front-end halves ────────────────────────────────────────────────── */

test('App.tsx gates on this file rather than restating the list', () => {
  const app = read('src/app/App.tsx');
  assert.match(app, /import \{ ADMIN_HOME, isOwnerOnlyRoute \} from ".\/lib\/adminAccess"/);
  assert.match(app, /isOwnerOnlyRoute\(currentPath\)/);
  /* The old behaviour: `isStaff` returned with no further check, so an
     administrator held the owner's route access. */
  assert.ok(
    !/const isStaff = isPlatformOwner \|\| isElevated;\s*\n\s*if \(isStaff\) \{\s*\n\s*console\.log/.test(app),
    'the staff branch returns before the owner-only check again',
  );
});

test('sign-in sends an administrator to their own dashboard, not the owner\'s', () => {
  const login = read('src/app/pages/Login.tsx');
  assert.match(login, /import \{ ADMIN_HOME \} from '\.\.\/lib\/adminAccess'/);
  assert.match(login, /navigateOnce\(ADMIN_HOME\)/);
  assert.ok(
    !/navigateOnce\('owners-dashboard'\)/.test(login),
    'sign-in sends somebody to the owner control centre again',
  );
});

test('the role switcher is the owner\'s alone', () => {
  const switcher = read('src/app/components/RoleSwitcher.tsx');
  assert.match(switcher, /const canUse = isOwner \|\| OWNER_EMAILS\.includes\(authEmail\)/);
  /* The assignment, not any mention of it — the comment above that line
     quotes the old expression on purpose, to record what was wrong. */
  assert.ok(
    !/canUse = [^;]*isAdmin/.test(switcher),
    'an administrator can preview every portal again',
  );
  /* And the flag is not even pulled out of the context any more. */
  assert.ok(!/useAuth\(\)[^;]*isAdmin/.test(switcher));
});

test('the client no longer calls an administrator the owner', () => {
  const auth = read('src/app/contexts/AuthContext.tsx');
  assert.match(auth, /if \(json\.isPlatformOwner\) setIsOwner\(true\);/);
  assert.ok(
    !/json\.isPlatformOwner \|\| json\.isAdmin\) setIsOwner/.test(auth),
    'isOwner is set true for admins again',
  );
  /* Still recognised AS an admin, or the new tabs never render. */
  assert.match(auth, /if \(json\.isAdmin\) setIsAdminStaff\(true\);/);
  assert.match(auth, /isAdminStaff \|\| isMasterAdmin/);
});

test('the admin alerts and the section buttons are mounted on the employee portal', () => {
  const portal = read('src/app/components/portals/EmployeePortalView.tsx');
  assert.match(portal, /import AdminAlertsPanel from '\.\.\/AdminAlertsPanel'/);
  assert.match(portal, /ADMIN_SECTIONS, ADMIN_SECTION_GROUPS/);
  /* Guarded on the role, not only on the tab. */
  assert.match(portal, /isAdmin && activeTab === 'admin-alerts'/);
  assert.match(portal, /isAdmin && activeTab === 'admin-sections'/);
  /* Every section gets its own icon; a missing one falls back rather than
     rendering `undefined` as a component and blanking the tab. */
  assert.match(portal, /SECTION_ICONS\[entry\.route\] \|\| Shield/);
});

test('"admin-dashboard" is the employee portal, not the owner control centre', () => {
  assert.match(routesSource, /"admin-dashboard":\s+EmployeePortalView,/);
});
