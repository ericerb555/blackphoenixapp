/**
 * A TAB IN THE EMPLOYEE PORTAL CAN BE LINKED TO.
 *
 * Eric, 2026-12-09: *"yes make the timesheet tab linkable"* — after asking how
 * to reach the timesheet editor at all. The portal always opened on Dashboard,
 * so sending somebody to their timesheet was four sentences of directions and a
 * sideways swipe on a phone.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. every tab in the row is a value `?tab=` accepts, and the other way
 *      round — a tab added to one list and not the other is a tab nobody can
 *      link to, which is the drift this list exists to prevent
 *   2. an unknown or absent `?tab=` opens the Dashboard, not an empty portal
 *   3. the address bar follows the tab with `replaceState`, so copying the URL
 *      copies what is on screen without filling the Back button with tabs
 *   4. Dashboard drops the parameter, so the plain portal link stays plain
 *   5. an administrator's tab, opened by somebody who is not one, lands on
 *      their dashboard rather than a blank panel
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const portal = read('src/app/components/portals/EmployeePortalView.tsx');

/** The ids `?tab=` accepts. */
const declared = (() => {
  const block = portal.slice(portal.indexOf('const TAB_IDS = ['), portal.indexOf('] as const;'));
  return new Set([...block.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]));
})();

/** The ids the row renders, read from the array the tab bar is built from. */
const inRow = (() => {
  const from = portal.indexOf('{ id: \'dashboard\', label: \'Dashboard\'');
  const to = portal.indexOf('].map((tab) => {', from);
  assert.ok(from > 0 && to > from, 'the tab row is not where this test thinks it is');
  return new Set([...portal.slice(from, to).matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => m[1]));
})();

test('every tab in the row can be linked to, and every linkable id is a tab', () => {
  assert.ok(inRow.size >= 14, `only ${inRow.size} tabs found — the row moved`);
  for (const id of inRow) {
    assert.ok(declared.has(id), `the row shows "${id}" but ?tab=${id} would not open it`);
  }
  for (const id of declared) {
    assert.ok(inRow.has(id), `?tab=${id} is accepted but no such tab is in the row`);
  }
});

test('the timesheet is one of them, which is the whole point', () => {
  assert.ok(declared.has('timesheet'));
  assert.ok(inRow.has('timesheet'));
});

test('an unknown tab opens the dashboard rather than an empty portal', () => {
  assert.match(portal, /\(TAB_IDS as readonly string\[\]\)\.includes\(asked\)/,
    'anything at all would be accepted as a tab');
  assert.match(portal, /useState<TabId>\(\(\) => tabFromUrl\(\) \?\? 'dashboard'\)/,
    'the opening tab does not come from the link');
  /* Read inside a try, because this runs on first render. */
  assert.match(portal, /function tabFromUrl\(\): TabId \| null \{\s*try \{/);
});

test('the address bar follows the tab, without filling the Back button', () => {
  assert.match(portal, /window\.history\.replaceState\(window\.history\.state, '', url\.toString\(\)\)/);
  /* Stripped of comments first: the note above that effect names pushState in
     order to say why it is not what this uses. */
  const code = portal.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(
    !/pushState/.test(code),
    'pushState would make leaving the portal take one Back press per tab read',
  );
  /* And only the query is touched: App.tsx routes on the pathname alone. */
  assert.match(portal, /url\.searchParams\.set\('tab', activeTab\)/);
  assert.ok(!/window\.location\.pathname =/.test(portal), 'that would be navigating, not labelling');
});

test('the dashboard drops the parameter instead of writing ?tab=dashboard', () => {
  assert.match(portal, /if \(activeTab === 'dashboard'\) url\.searchParams\.delete\('tab'\);/);
});

test('back and forward move between tabs', () => {
  assert.match(portal, /window\.addEventListener\('popstate', onPop\)/);
  assert.match(portal, /window\.removeEventListener\('popstate', onPop\)/, 'a listener left behind');
  assert.match(portal, /const onPop = \(\) => setActiveTab\(tabFromUrl\(\) \?\? 'dashboard'\)/);
});

test('a link to an admin tab does not hand an employee an admin tab', () => {
  assert.match(portal, /const ADMIN_ONLY_TABS = new Set<TabId>\(\['admin-alerts', 'admin-sections'\]\)/);
  assert.match(portal, /if \(!isAdmin && ADMIN_ONLY_TABS\.has\(activeTab\)\) setActiveTab\('dashboard'\)/);
  /* The bodies stay guarded as well — the bounce is about what is shown, and
     this is about what may render at all. */
  assert.match(portal, /\{isAdmin && activeTab === 'admin-alerts' &&/);
  assert.match(portal, /\{isAdmin && activeTab === 'admin-sections' &&/);
});
