/**
 * The design centre printed our hourly rate on a customer's screen.
 *
 * Eric, 2026-12-06: *"the labor rates are internal cost basis, customers
 * shouldnt see them."*
 *
 * WHAT WAS WRONG
 *
 * `GET /labor-rates/get`, `GET /pricing-config/get` and `GET /labor-tasks/get`
 * were open to any signed-in account. `design-center` / `deck-designer` mounts
 * `DeckQuotePanel`, `RoomDesigner`, `FlooringTakeoff` and `OpeningsTakeoff`
 * with **no role check at all**, and the panel's Labour row renders
 * `Labour at ${money(opts.labourRate)}/hr` — so the rate was not merely in a
 * network response, it was on the screen, along with `Margin {n}%` from
 * `pricing_config`.
 *
 * THE REASON THE READ WAS OPEN, AND WHY IT DID NOT HOLD
 *
 * `labor-rates/save` carried it: *"Reading stays open to any signed-in user
 * because the pipeline prices work with them."* The pipeline does not price
 * over HTTP. Eleven server-side `kv.get('labor_rates:global')` /
 * `pricing_config:global` reads do the pricing in-process; the only callers of
 * these three routes are browsers. So nothing the pipeline does depends on the
 * open read, which is what made closing it safe.
 *
 * STAFF, NOT ADMIN: the three `/save` siblings stay administrator-only, because
 * changing what every quote charges is a different act from reading the card.
 * An estimator needs to read it, so the test is `isTrustedStaff`.
 *
 * AND A REFUSAL MUST NOT BECOME A WRONG NUMBER
 *
 * Falling through to zeros would set `marginPct: 0` and `taxRatePct: 0`, which
 * silently drops the margin and the tax out of the total — an understated
 * figure shown to the person least able to know it is wrong. Worse than no
 * figure. The panel withholds the money block instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STAFF_ROLE_SET, isTrustedStaff } from '../supabase/functions/server/trustedRole.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const server = read('supabase/functions/server/index.tsx');

/* ── the guard ───────────────────────────────────────────────────────────── */

test('the guard exists and refuses with a 403, not an empty answer', () => {
  const guard = server.slice(
    server.indexOf('async function requireCostBasisStaff'),
    server.indexOf("app.get('/make-server-3eae23a6/labor-rates/get'"),
  );
  assert.ok(guard.length > 100, 'requireCostBasisStaff was not found');
  assert.match(guard, /isTrustedStaff\(actor\)/);
  assert.match(guard, /Sign in required\./);
  assert.match(guard, /internal/);
  assert.match(guard, /403/);
  /* The actor the global gate already resolved, so this costs no extra call. */
  assert.match(guard, /c\.get\('actor'\)/);
});

test('all three reads are behind it', () => {
  for (const route of ['labor-rates/get', 'pricing-config/get', 'labor-tasks/get']) {
    const start = server.indexOf(`app.get('/make-server-3eae23a6/${route}'`);
    assert.ok(start > 0, `${route} not found`);
    const body = server.slice(start, start + 700);
    assert.match(body, /requireCostBasisStaff\(c\)/, `${route} is still open`);
  }
});

test('the stale reason on the save route was corrected, not left to mislead', () => {
  /*
   * `\s*\n` rather than a bare `\n`, which is not pedantry.
   *
   * git on Windows with the default `core.autocrlf=true` checks these files
   * out CRLF while the repository stores LF, so a pattern whose `\n` has
   * nothing to absorb the preceding `\r` behaves differently depending on who
   * cloned the repo. Both assertions below were wrong in that checkout, and in
   * opposite directions: the match FAILED on a correct file, and the negative
   * check PASSED VACUOUSLY — it could never have caught the stale note it
   * exists to catch. The second is the dangerous one.
   *
   * The other source-shape tests in this suite already write `\s*\n\s*` for
   * this reason; these two were the exception.
   */
  assert.ok(
    !/Reading stays open to any signed-in user because the\s*\n\s*\/\/ pipeline prices work with them\./.test(server),
    'the note still claims the read must stay open',
  );
  assert.match(server, /the pipeline prices from\s*\n\s*\/\/ `kv\.get\('labor_rates:global'\)` inside this process/);
});

/* ── who that admits and who it keeps out ────────────────────────────────── */

test('every company-side role still reads the rate card', () => {
  for (const role of ['owner', 'admin', 'master_admin', 'management', 'staff',
    'employee', 'project_manager', 'estimator', 'office']) {
    assert.equal(isTrustedStaff({ app_metadata: { role } }), true, `${role} lost the rate card`);
    assert.ok(STAFF_ROLE_SET.has(role));
  }
});

test('no portal account reads it — this is the whole point', () => {
  for (const role of ['customer', 'vendor', 'tenant', 'landlord', 'investor',
    'advertiser', 'subcontractor', 'property_manager', 'condo_manager',
    'condo_association', 'territory_owner']) {
    assert.equal(isTrustedStaff({ app_metadata: { role } }), false,
      `${role} can still read our cost basis`);
  }
});

test('an account with no role at all reads nothing', () => {
  assert.equal(isTrustedStaff({}), false);
  assert.equal(isTrustedStaff(null), false);
});

/* ── and the panel does not turn a refusal into a wrong total ────────────── */

const panel = read('src/app/components/DeckQuotePanel.tsx');

test('a 403 is recorded rather than falling through to zeros', () => {
  assert.match(panel, /rateRes\.status === 403 \|\| cfgRes\.status === 403/);
  assert.match(panel, /setBasisDenied\(true\)/);
});

test('NO money at all is rendered when pricing is withheld', () => {
  /*
   * Eric, 2026-12-06: *"they should not see any priceing unless i send a quote
   * out of the design center."* Stricter than the first version of this
   * change, which kept a Materials row — wrong twice over: it is pricing, and
   * with `/quote/price-lines` already refusing a portal account there are no
   * material prices to add up, so it rendered "$0.00", a figure both forbidden
   * and false.
   */
  assert.match(panel, /\{basisDenied \?/);
  assert.match(panel, /Your price comes from the office/);
  /* The TOTALS split — `{basisDenied ? (` — not the per-line one above it,
     which is `{basisDenied ? null : …` and matches a looser search first. */
  const split = panel.indexOf('{basisDenied ? (');
  assert.ok(split > 0, 'the totals split was not found');
  const denied = panel.slice(split, panel.indexOf(') : (', split));
  assert.ok(!/money\(/.test(denied), 'the withheld branch still renders a figure');
  assert.ok(!/Row label="Materials"/.test(denied), 'the Materials row is back');
});

test('the per-line money column goes too, including the labour one', () => {
  /* The labour branch has no `unpriced` guard of its own, so without this it
     printed "$0.00" on every labour line once the rate card closed. */
  assert.match(panel, /\{basisDenied \? null : l\.category === 'Labour'/);
});

test('a customer cannot reach for the quote button', () => {
  /* A quote is sent by the office. The server refuses the write anyway, but a
     button that only ever fails reads as a fault in the product. */
  assert.match(panel, /Save the design and Black Phoenix will quote it/);
  assert.match(panel, /!basisDenied && dirty &&/);
});

test('the notice about a short total goes when the total does', () => {
  assert.match(panel, /!basisDenied && unpricedCount > 0 &&/);
});

test('material prices were already closed to portal accounts', () => {
  /* Not my change — `/quote/price-lines` has been administrator-only, with the
     reason written next to it. Asserted so it stays that way: it is the other
     half of "no pricing in the design centre". */
  const route = server.slice(server.indexOf("app.post('/make-server-3eae23a6/quote/price-lines'"));
  assert.match(route.slice(0, 1200), /intakeIsAdmin\(actor\)/);
  assert.match(route.slice(0, 1200), /Administrator access is required/);
});

test('the hourly rate and the margin are only ever in the staff branch', () => {
  /* Both of these render our cost basis, so neither may sit outside the
     `basisDenied ? … : …` split. Checked by position: the denied branch must
     open before the first mention of either. */
  const split = panel.indexOf('{basisDenied ? (');
  const rateRow = panel.indexOf('/hr`');
  const marginRow = panel.indexOf('Margin ${opts.marginPct}');
  assert.ok(split > 0 && rateRow > split, 'the hourly rate renders before the guard');
  assert.ok(marginRow > split, 'the margin renders before the guard');
});
