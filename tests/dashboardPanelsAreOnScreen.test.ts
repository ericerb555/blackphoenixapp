/**
 * A panel mounted after the early return is a panel nobody can see.
 *
 * `UnifiedDashboard` renders two different screens from one file:
 *
 *     if (!classicLayout) {
 *       return (<><CommandCenterHome … /></>);   ← what /unified-dashboard shows
 *     }
 *     …five hundred lines…
 *     <div className="flex-1 overflow-y-auto p-6">  ← only with ?classic=1
 *
 * Anything added to the second one does not exist. This has now happened
 * twice:
 *
 *   the AI estimator button   "reachable ONLY from the classic layout's
 *                             Operations tab... Eric found that the way anybody
 *                             would: 'i dont have that button?'"
 *   the needs-you panel       built 2026-11-30, rebuilt 2026-12-01 with
 *                             thirty-second polling, and never once on screen.
 *                             "i still dont see anything on the unified dash
 *                             that updates every 30 seconds to alert someone
 *                             that things need attention it just gets lost in
 *                             the app."
 *
 * Two days of work on a section that was not rendered. The comment in the file
 * is not enough on its own — the first occurrence of it did not stop the
 * second — so the position is asserted here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* CRLF normalised: this repository has both, and an index into the wrong one
   is off by the number of lines above it. */
const source = readFileSync('src/app/pages/UnifiedDashboard.tsx', 'utf8')
  .split('\r\n').join('\n');

/** Where the file stops drawing the screen people actually get. */
const earlyReturn = source.indexOf('if (!classicLayout)');
/** The classic layout's scroll container — everything after this is behind ?classic=1. */
const classicOnly = source.indexOf('<div className="flex-1 overflow-y-auto p-6">');

test('the file still has the two layouts this test is about', () => {
  assert.ok(earlyReturn > 0, 'the `if (!classicLayout)` early return is gone — re-read this file');
  assert.ok(classicOnly > earlyReturn, 'the classic scroll container should follow the early return');
});

for (const panel of ['NeedsYouPanel', 'UnconfirmedPaymentsBanner']) {
  test(`${panel} IS ON THE SCREEN /unified-dashboard ACTUALLY SHOWS`, () => {
    const first = source.indexOf(`<${panel}`);
    assert.ok(first > 0, `${panel} is not mounted anywhere`);
    assert.ok(
      first > earlyReturn && first < classicOnly,
      `${panel} is mounted only in the classic layout, which needs ?classic=1 to reach. `
      + 'Mount it inside the `if (!classicLayout)` return as well.',
    );
  });
}

test('the needs-you panel navigates through the page, not the address bar', () => {
  /*
   * `handleNavigation` normalises the path and keeps the page's own routing;
   * the classic copy uses window.location.href, which reloads the whole app.
   * Either works, but the new screen should use the one it already has.
   */
  const block = source.slice(earlyReturn, classicOnly);
  assert.match(block, /<NeedsYouPanel onNavigate=\{\(route\) => handleNavigation\(route\)\}/);
});

test('every route the attention panel can send someone to is a real page', async () => {
  /*
   * The first version pointed at `team`, which is not a route — the light
   * would have taken him to a 404. The roster lives on HREmployeeHub, whose
   * path is `hr-employee-hub`.
   *
   * Read out of the route table rather than listed here, so adding a route
   * cannot drift from this check.
   */
  const routes = readFileSync('src/app/routes.tsx', 'utf8');
  const rules = readFileSync('supabase/functions/server/attentionItems.ts', 'utf8');

  /*
   * A route may carry a query string now — `admin-dashboard?tab=trash-rates`
   * opens the tab holding the junk requests, because landing on the page
   * alone showed the wrong one. Only the path is a route; the query is the
   * page's own business.
   */
  const used = [...rules.matchAll(/route:\s*'([a-z0-9-]+)(?:\?[^']*)?'/g)].map((m) => m[1]);
  assert.ok(used.length >= 5, `expected the attention rules to name routes, found ${used.length}`);

  for (const route of used) {
    assert.ok(
      routes.includes(`"${route}":`),
      `attentionItems sends people to '${route}', which is not in routes.tsx`,
    );
  }
});

/* ── a portal tab needs three things, or it is unreachable ───────────────── */

test('THE RECEIPTS TAB IS REACHABLE — union, nav and content', () => {
  /*
   * Three separate places have to agree before a tab exists, and this file
   * already carries two cases of something being built and never rendered.
   * `EmployeePortalView` has its own version of the trap: the `messages` tab
   * was "rendered and unreachable — the case existed, the state allowed it,
   * and nothing ever set it", so an employee had no way to reach the office
   * at all. Same shape, so the same kind of assertion.
   */
  const portal = readFileSync('src/app/components/portals/EmployeePortalView.tsx', 'utf8')
    .split('\r\n').join('\n');

  /* The union has to ALLOW it — not end with it. This read
     /'messages' \| 'guide' \| 'receipts'>/, which pinned `receipts` to the last
     position, so adding the administrator's two tabs after it failed a test
     about receipts. The question is membership. */
  assert.match(portal, /const \[activeTab, setActiveTab\] = useState<[^>]*\| 'receipts'/,
    'the activeTab union has to allow it');
  assert.match(portal, /\{ id: 'receipts', label: 'Receipts', icon: ReceiptIcon \},/,
    'the nav has to offer it');
  assert.match(portal, /\{activeTab === 'receipts' && <EmployeeReceipts /,
    'and something has to render when it is chosen');

  /* The icon it names must actually be imported, or the nav throws. */
  assert.match(portal, /Receipt as ReceiptIcon/);
});

test('the receipts panel asks the server for the amount rather than computing it', () => {
  /*
   * Same rule as the store checkout: "an item that cannot be priced is
   * refused rather than sold at the price the browser suggested." The phone
   * sends what was typed; the server validates and returns the figure.
   */
  const panel = readFileSync('src/app/components/portals/EmployeeReceipts.tsx', 'utf8');
  assert.match(panel, /totalCost: amount\.trim\(\)/, 'it sends the text, not a number it worked out');
  assert.ok(!/totalCost:\s*Number\(/.test(panel), 'the browser must not decide the amount');

  /* And the camera opens on the receipt, not the photo library. */
  assert.match(panel, /capture="environment"/);
  assert.match(panel, /inputMode="decimal"/, 'the number pad for an amount');
});
