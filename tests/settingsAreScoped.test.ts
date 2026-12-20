/**
 * A SECOND COMPANY CANNOT MOVE THE FIRST'S NUMBERS.
 *
 * Eric, 2026-12-20, having decided a territory licence is "one licensee per town
 * per trade": a licensee runs their own business on this platform. Two settings
 * made that unsafe, and both were verified against production before being
 * changed:
 *
 *   `service_area_settings`  resolved by prefix scan over EVERY row,
 *                            newest `updated_at` wins, across accounts. The
 *                            file said so itself: "the last thing you saved is
 *                            the thing that applies". A licensee saving 25
 *                            miles would have decided whether Black Phoenix's
 *                            customers are told they are out of area.
 *                            Live rows: the owner's 55 from 2026-09-27, and an
 *                            `anonymous` 50 from May.
 *   `trash_rates:global`     one key, no company in it, read twice and written
 *                            once. A licensee's dump fees would have been Black
 *                            Phoenix's dump fees.
 *
 * The house keeps its existing values and `trash_rates:global` keeps its name,
 * so nothing moves for Eric and nothing needs migrating. What changes is that
 * a licensee has somewhere else to write, and the house can no longer be
 * written to by somebody else's save.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
/*
 * From `serviceAreaScope.ts`, which is the same rule with no database in it —
 * `serviceArea.ts` imports `kv_store.tsx` and this runner cannot load a `.tsx`,
 * which is exactly why the rule was split out to be testable.
 */
import {
  HOUSE_SCOPE, companyScope, serviceAreaKey,
} from '../supabase/functions/server/serviceAreaScope.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const area = read('supabase/functions/server/serviceArea.ts');
const estimator = read('supabase/functions/server/trash-estimator.tsx');

/* ── the scope ───────────────────────────────────────────────────────────── */

test('the house and a licensee have different keys', () => {
  assert.equal(serviceAreaKey(HOUSE_SCOPE), 'service_area_settings:house');
  assert.equal(serviceAreaKey(companyScope('CO_7')), 'service_area_settings:company:co_7');
  /* Case is not part of an id, the same way it is not part of a licence cell. */
  assert.equal(companyScope(' CO_7 '), companyScope('co_7'));
});

test('a company id that is not there is the house, not a key with a hole in it', () => {
  /* `service_area_settings:company:` would be one shared row that every
     unidentified caller writes to — the original bug with extra steps. */
  assert.equal(companyScope(''), HOUSE_SCOPE);
  assert.equal(companyScope(null), HOUSE_SCOPE);
  assert.equal(companyScope(undefined), HOUSE_SCOPE);
});

/* ── the house keeps what it has ─────────────────────────────────────────── */

test('the house reads its own key first, then the legacy rows', () => {
  assert.match(area, /const own = \(await kv\.get\(serviceAreaKey\(scope\)\)\.catch\(\(\) => null\)\) as any;/);
  /* The fallback is what keeps today's answer — the owner's 55 — in force until
     somebody saves again. Removing it would silently drop the radius to 50. */
  assert.match(area, /const rows = await kv\.entriesByPrefix\("service_area_settings"\);/);
});

test('a licensee row can never be the newest row the house reads', () => {
  assert.match(area, /if \(String\(row\?\.key \|\| ""\)\.includes\(":company:"\)\) continue;/);
});

test('a licensee does not inherit the house radius', () => {
  /* A number somebody else chose for a different patch is not a default. */
  assert.match(area, /if \(scope !== HOUSE_SCOPE\) return SERVICE_AREA_RADIUS_FALLBACK_MILES;/);
  assert.match(area, /export const SERVICE_AREA_RADIUS_FALLBACK_MILES = 50;/);
});

/* ── the rates ───────────────────────────────────────────────────────────── */

test('the house keeps the key it already has, so nothing is migrated', () => {
  assert.match(estimator, /scope === HOUSE_SCOPE \? "trash_rates:global" : `trash_rates:\$\{scope\}`/);
  /* And no call site names the raw key any more — three of them did. */
  assert.ok(
    !/kv\.(get|set)\("trash_rates:global"/.test(estimator),
    'a call site is back to the global key, so a licensee would write the house rates',
  );
});

test('every rates call goes through the one scope function', () => {
  assert.equal((estimator.match(/trashRatesKey\(ratesScopeFor\(\)\)/g) || []).length, 3);
});

test('the pricer derives its scope from the JOB, and says so', () => {
  /*
   * The trap worth naming: this endpoint is public — a visitor off a texted
   * link has no session — so "whose rates" cannot be answered from an account.
   * It has to come from where the work is, through the licence.
   */
  assert.match(estimator, /derive from the JOB, not from the account/);
  assert.match(estimator, /territoryLicence\.coversJob/);
});
