/**
 * What a supplier quotes us is not readable by everybody signed in.
 *
 * Eric's standing instruction: *"i dont want my buisness to be leaked out of
 * this app."* A supplier's price base is exactly that — it is what Black
 * Phoenix pays, and a competing vendor or a tenant seeing it is the thing
 * tenant isolation exists to prevent.
 *
 * FOUND 2026-12-08, while wiring the vendor-quote reader into the RFQ surface.
 *
 * `supplier-rfqs` and `supplier_audits` were registered through
 * `registerFieldOpsCollection`, whose handlers checked NOTHING. The auth wall
 * gives an unlisted route tier `user`, which is any signed-in account, and
 * every portal customer, tenant, vendor and subcontractor is signed in. So the
 * price every supplier quoted on every RFQ was readable by all of them.
 *
 * The quote and award routes on the same records were guarded all along, which
 * is what made it easy to miss: the writes were protected and the LIST was not.
 *
 * Checked against the source rather than over HTTP, because proving it live
 * needs a signed-in non-staff account and the live app has real suppliers in it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync('supabase/functions/server/index.tsx', 'utf8');

test('THE SUPPLIER COLLECTIONS ARE REGISTERED WITH A GUARD', () => {
  for (const route of ['supplier-rfqs', 'supplier-audits']) {
    const line = index.split('\n').find((l) => l.includes(`registerFieldOpsCollection('${route}'`));
    assert.ok(line, `${route} is no longer registered — check what replaced it`);
    assert.match(
      line!,
      /requireSupplierStaff\s*\)/,
      `${route} must pass a guard: without one its list is readable by any signed-in account`,
    );
  }
});

test('ALL FOUR REGISTERED HANDLERS RUN THE GUARD BEFORE ANY WORK', () => {
  /*
   * The registrar makes a GET, a POST, a PUT and a DELETE. Guarding the list
   * and leaving the delete open would be worse than no fix at all, because the
   * obvious reading of "it has a guard" is that all of it does.
   */
  const start = index.indexOf('function registerFieldOpsCollection(');
  assert.ok(start > 0, 'the registrar has moved — this test needs rewriting, not deleting');
  const end = index.indexOf("registerFieldOpsCollection('job-sites'", start);
  assert.ok(end > start);
  const body = index.slice(start, end);

  const handlers = body.match(/app\.(get|post|put|delete)\(/g) || [];
  const guards = body.match(/const refused = await guard\(c\)/g) || [];
  assert.equal(
    guards.length,
    handlers.length,
    `${handlers.length} handlers but ${guards.length} guard calls — one of them is open`,
  );
  assert.ok(handlers.length >= 4, 'the registrar should still make at least four routes');
});

test('THE GUARD IS THE SAME ONE THE WRITE ROUTES ALREADY USED', () => {
  /*
   * Not a new rule invented here. `requireSupplierStaff` already decided who
   * may record a quote or award an RFQ; a second, laxer answer for reading the
   * same records is how the two drift apart.
   */
  assert.match(
    index,
    /async function requireSupplierStaff\(c: any\): Promise<Response \| null> \{/,
    'requireSupplierStaff is the shared gate and must stay declared',
  );
  const guardBody = /async function requireSupplierStaff[\s\S]{0,500}?\n\}/.exec(index)![0];
  assert.match(guardBody, /Sign in required/, 'it refuses an unsigned caller');
  assert.match(guardBody, /intakeIsAdmin|STAFF_VIEW_ROLES/, 'and anybody who does not work here');
});

test('THE SUPPLIER TABS SEND A SESSION, NOT THE KEY IN THE BUNDLE', () => {
  /*
   * The other half of the same fault, on the client. Both tabs sent
   * `publicAnonKey` as the bearer token — the publishable key that ships inside
   * the browser bundle — so every call was 401 and the panels had never loaded
   * for anybody. Proved against production on 2026-12-08: HTTP 401, "Sign in
   * required."
   *
   * `authedHeaders()` throws when there is no session rather than falling back
   * to the anon key, which is the behaviour a route carrying supplier pricing
   * wants.
   */
  for (const file of [
    'src/app/components/suppliers/SupplierRfqTab.tsx',
    'src/app/components/suppliers/SupplierAuditTab.tsx',
  ]) {
    const src = readFileSync(file, 'utf8');
    /*
     * COMMENTS STRIPPED FIRST. Both files now carry a note explaining what
     * `publicAnonKey` did here, and a test that forbids the word outright would
     * fail on the explanation of its own rule — which is a test that makes the
     * file worse by forcing the reasoning out of it.
     */
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.equal(
      /publicAnonKey/.test(code),
      false,
      `${file} must not authenticate supplier pricing with the key in the bundle`,
    );
    assert.match(src, /await authedHeaders\(\)/, `${file} sends the signed-in user's token`);
  }
});
