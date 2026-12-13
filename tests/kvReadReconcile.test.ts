/**
 * THE KV READ THAT HAS 404D SINCE IT WAS WRITTEN, AND WHAT FIXING IT COSTS.
 *
 * `loadFromDatabase` asked `GET /kv/get/<key>` with the key as a path
 * segment; the route reads `?key=`. So every read failed, every `loadDual`
 * fell through to `localStorage`, and thirteen keys -- the HR roster and its
 * pay rates, the company list, portal clients, the media library, branding,
 * settings -- lived in whichever browser typed them while `saveDual` wrote a
 * server copy nobody read back.
 *
 * Correcting the URL flips all thirteen from browser-first to server-first in
 * one step, on live records. Production holds three employees; a browser
 * holding five would have shown three and then overwritten the other two in
 * localStorage. So the read RECONCILES. Eric chose that on 2026-12-12 over
 * "the server wins outright", knowing the cost: a row deleted in a browser
 * while the server still holds it comes back, once, visibly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reconcileLoaded } from '../src/app/lib/reconcileLoaded.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* -- the URL -------------------------------------------------------------- */

test('THE READ ASKS THE ROUTE THE WAY THE ROUTE LISTENS', () => {
  const db = strip(read('src/app/lib/database.ts'));
  assert.match(db, /\/kv\/get\?key=\$\{encodeURIComponent\(userKey\)\}/);
  assert.doesNotMatch(db, /\/kv\/get\/\$\{encodeURIComponent/, 'the key is a path segment again');

  // And that is what the server reads, which is the half that never moved.
  const server = strip(read('supabase/functions/server/index.tsx'));
  const route = server.slice(server.indexOf("app.get('/make-server-3eae23a6/kv/get'"));
  assert.match(route.slice(0, 300), /const key = c\.req\.query\('key'\);/);
});

/* -- what reconciling does ------------------------------------------------ */

const EMP = (id: string, firstName: string, payRate: number) =>
  ({ id, firstName, lastName: 'Parsons', payRate });

test('A ROW ONLY THIS BROWSER HAS EVER HELD SURVIVES', () => {
  // The exact shape of the hazard: server 3, browser 5.
  const server = [EMP('1', 'Eric', 0), EMP('2', 'Codey', 30), EMP('3', 'Michael', 28)];
  const local = [...server, EMP('4', 'Sarah', 26), EMP('5', 'Dan', 24)];

  const { value, changed } = reconcileLoaded(server, local);
  assert.equal(changed, true, 'the union is not pushed back up');
  assert.deepEqual(value.map((r: any) => r.firstName), ['Eric', 'Codey', 'Michael', 'Sarah', 'Dan']);
  assert.equal(value.find((r: any) => r.firstName === 'Sarah').payRate, 26, 'a pay rate was lost');
});

test('a row both sides know takes the SERVER copy', () => {
  /* The server is still the source of truth for anything it has heard of --
     otherwise a stale tab's idea of a pay rate would win on every load. */
  const { value, changed } = reconcileLoaded(
    [EMP('2', 'Codey', 30)],
    [EMP('2', 'Codey', 999)],
  );
  assert.equal(changed, false);
  assert.equal(value[0].payRate, 30);
});

test('rows match on the write side’s identity, whichever field carries it', () => {
  // An id on both sides: matched on the id, case-insensitively.
  assert.equal(reconcileLoaded([{ id: 'A', firstName: 'Codey' }], [{ id: 'a', firstName: 'Codey' }]).value.length, 1);
  // No id anywhere, an email on both: matched on the email.
  assert.equal(reconcileLoaded([{ email: 'codey@bp.test' }], [{ email: 'CODEY@bp.test' }]).value.length, 1);
  // Neither an id nor an email: matched on the name.
  assert.equal(
    reconcileLoaded([{ firstName: 'Ann', lastName: 'Lee' }], [{ firstName: 'ann', lastName: 'LEE' }]).value.length,
    1,
  );
});

test('A ROW IDENTIFIED DIFFERENTLY ON EACH SIDE IS KEPT TWICE, and that is the known edge', () => {
  /*
   * `rowKeyOf` gives a row ONE key: its id if it has one, else its email, else
   * its name. So a server row carrying an id and a browser row carrying only
   * an email do not match, and that person appears twice after this load.
   *
   * Left this way deliberately. Matching across several identity fields here
   * would be a SECOND opinion about what makes two rows the same person, and
   * `mergeRoster` has the first -- two opinions is how a merge loses somebody.
   * `HREmployeeHub` puts an id on every row it creates, so this needs a row
   * hand-typed before ids were consistent.
   *
   * Asserted rather than left to be found: a duplicate is visible and can be
   * deleted, which is the better failure than a pay rate silently vanishing.
   */
  const { value, changed } = reconcileLoaded(
    [{ id: 'a', email: 'codey@bp.test', firstName: 'Codey' }],
    [{ email: 'codey@bp.test', firstName: 'Codey' }],
  );
  assert.equal(value.length, 2);
  assert.equal(changed, true);
});

test('an unkeyed row is not appended again on every load', () => {
  /*
   * A row with no id, email or name cannot be matched by identity. Matching it
   * by being the same row is what stops the list growing by one on every
   * single page load, for ever.
   */
  const row = { note: 'no identity at all' };
  const once = reconcileLoaded([row], [row]);
  assert.equal(once.value.length, 1);
  assert.equal(once.changed, false);

  // A genuinely different unkeyed row is still kept.
  const twice = reconcileLoaded([row], [row, { note: 'a different one' }]);
  assert.equal(twice.value.length, 2);
  assert.equal(twice.changed, true);
});

test('AN EMPTY SERVER LIST DOES NOT WIPE A BROWSER FULL OF ROWS', () => {
  /*
   * This is `hr_payroll` in production today: an empty array. "The server
   * wins" would have emptied the screen.
   */
  const local = [EMP('1', 'Eric', 0), EMP('2', 'Codey', 30)];
  const { value, changed } = reconcileLoaded([], local);
  assert.equal(value.length, 2);
  assert.equal(changed, true);
});

test('settings blobs take the server value whole, never half-merged', () => {
  /* An object is a settings record. A half-merged one is worse than either
     copy of it, so there is no field-level merge here on purpose. */
  const { value, changed } = reconcileLoaded(
    { radiusMiles: 30, base: 'Manchester' },
    { radiusMiles: 45, extra: 'from this browser' },
  );
  assert.deepEqual(value, { radiusMiles: 30, base: 'Manchester' });
  assert.equal(changed, false);
});

test('nothing on one side means the other side, unchanged', () => {
  const local = [EMP('1', 'Eric', 0)];
  assert.deepEqual(reconcileLoaded(null, local), { value: local, changed: false });
  assert.deepEqual(reconcileLoaded(undefined, local), { value: local, changed: false });
  const server = [EMP('2', 'Codey', 30)];
  assert.deepEqual(reconcileLoaded(server, null), { value: server, changed: false });
  // An array on one side and an object on the other: the server's, untouched.
  assert.deepEqual(reconcileLoaded(server, { not: 'a list' }), { value: server, changed: false });
});

/* -- the fallback still works --------------------------------------------- */

test('a dead host still falls back to the browser, exactly as before', () => {
  /*
   * The behaviour everything has actually relied on. `loadFromDatabase`
   * returns null on any non-OK response or a thrown fetch, and `loadDual`
   * then answers with localStorage and sends it up in the background.
   */
  const db = strip(read('src/app/lib/database.ts'));
  assert.match(db, /if \(!response\.ok\) \{[\s\S]{0,400}return null;/);
  assert.match(db, /if \(localValue !== null && localValue !== undefined\) \{[\s\S]{0,200}saveToDatabase\(key, localValue\);[\s\S]{0,60}return localValue;/);
});

test('the union is written back so the next read has nothing to reconcile', () => {
  const db = strip(read('src/app/lib/database.ts'));
  assert.match(db, /if \(changed\) saveToDatabase\(key, value\);/);
});
