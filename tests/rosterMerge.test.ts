/**
 * A stale browser must not delete somebody off the payroll.
 *
 * Measured 2026-12-02: Codey Parsons was appended to the roster as w9, $30/hr
 * pay, $65/hr billed. A minute later the roster held a different Codey — w2,
 * $0, $0 — the shape `HREmployeeHub.tsx:245` produces from its defaults. The
 * page had rebuilt its array and saved the lot over the top, through
 * `saveDual('hr_employees', employees)` on every state change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isRosterKey, rowKeyOf, mergeRoster,
} from '../supabase/functions/server/rosterMerge.ts';

/** The two rows actually in production, in the fields that matter. */
const eric = () => ({
  id: '1a9f3ae4-0d46-4824-8d13-05c2193ca5e9',
  firstName: 'ericerb555', lastName: '', email: '',
  workerType: 'w2', payRate: 100, billRate: 0, status: 'active',
});
const codey = () => ({
  id: 'c5f254de-eecd-4d21-9651-ce15e3c6cc77',
  firstName: 'Codey', lastName: 'Parsons', email: 'codey.parsons@yahoo.com',
  workerType: 'w9', payRate: 30, billRate: 65, status: 'active',
});

/* ── which keys this touches ─────────────────────────────────────────────── */

test('only the roster keys, and nothing else', () => {
  assert.equal(isRosterKey('hr_employees_1a9f3ae4-0d46-4824-8d13-05c2193ca5e9'), true);
  assert.equal(isRosterKey('hr_employees'), true);
  for (const key of ['hr_payroll_x', 'customer_portal_clients_x', 'quote:abc', '', null, undefined]) {
    assert.equal(isRosterKey(key as any), false, JSON.stringify(key));
  }
});

/* ── the fault this exists for ───────────────────────────────────────────── */

test('A BROWSER THAT NEVER HEARD OF CODEY DOES NOT DELETE HIM', () => {
  /*
   * This is the exact sequence that happened. The screen loaded before he was
   * added, so its array has only Eric — and the old behaviour wrote that
   * array, taking Codey, his pay rate and his bill rate with it.
   */
  const stored = [eric(), codey()];
  const stale = [eric()];

  const out = mergeRoster(stored, stale);
  assert.equal(out.rows.length, 2);
  assert.equal(out.kept, 1, 'Codey survives because the stored copy knew him');

  const survived = out.rows.find((r) => r.firstName === 'Codey')!;
  assert.equal(survived.workerType, 'w9');
  assert.equal(survived.payRate, 30);
  assert.equal(survived.billRate, 65);
});

test('AND A REAL EDIT STILL WINS', () => {
  /*
   * Refusing the incoming row would make the screen feel broken. Somebody
   * pressing save on a rate change has to see the rate change.
   */
  const stored = [eric(), codey()];
  const edited = [eric(), { ...codey(), payRate: 34, billRate: 70 }];

  const out = mergeRoster(stored, edited);
  assert.equal(out.rows.length, 2);
  assert.equal(out.updated, 2);
  assert.equal(out.kept, 0);
  assert.equal(out.rows.find((r) => r.firstName === 'Codey')!.payRate, 34);
});

test('a new hire is added, not just merged over', () => {
  const dylan = { id: 'd1', firstName: 'Dylan', lastName: 'Erb', payRate: 25 };
  const out = mergeRoster([eric()], [eric(), dylan]);
  assert.equal(out.rows.length, 2);
  assert.equal(out.added, 1);
});

/* ── an empty array is not a command ────────────────────────────────────── */

test('AN EMPTY INCOMING ARRAY IS NOT A DELETE-ALL', () => {
  /*
   * React state initialises to `[]` and the save effect fires on mount, so the
   * first save from a screen whose load failed would otherwise wipe the whole
   * roster. Clearing it deliberately is not something that screen does.
   */
  const stored = [eric(), codey()];
  for (const incoming of [[], null, undefined, 'nonsense', 42, {}]) {
    const out = mergeRoster(stored, incoming as any);
    assert.equal(out.rows.length, 2, JSON.stringify(incoming));
    assert.equal(out.kept, 2);
    assert.equal(out.updated, 0);
  }
});

test('an empty store just takes what arrives', () => {
  const out = mergeRoster(null, [eric(), codey()]);
  assert.equal(out.rows.length, 2);
  assert.equal(out.added, 2);
  assert.equal(out.kept, 0);
});

/* ── how a row is recognised across two copies ──────────────────────────── */

test('the id first, then the email, then the name', () => {
  assert.match(rowKeyOf(codey()), /^id:c5f254de/);
  assert.equal(rowKeyOf({ email: 'A@B.com' }), 'email:a@b.com');
  assert.equal(rowKeyOf({ firstName: 'Codey', lastName: 'Parsons' }), 'name:codey parsons');
  /* Eric's row has an id and an EMPTY email, which is why email alone is not
     the key — it would collide every row with no address on it. */
  assert.match(rowKeyOf(eric()), /^id:1a9f3ae4/);
});

test('a row matched by name is updated, not duplicated', () => {
  /* The shape a hand-typed row has before ids were consistent. */
  const stored = [{ firstName: 'Joshua', lastName: 'Parson', payRate: 0 }];
  const out = mergeRoster(stored, [{ firstName: 'Joshua', lastName: 'Parson', payRate: 28 }]);
  assert.equal(out.rows.length, 1, 'one Joshua, not two');
  assert.equal(out.rows[0].payRate, 28);
  assert.equal(out.updated, 1);
});

test('a row with nothing to match on is taken at face value', () => {
  /* It cannot be reconciled, and dropping it would lose what somebody typed. */
  const out = mergeRoster([eric()], [eric(), { payRate: 22 }]);
  assert.equal(out.rows.length, 2);
  assert.equal(out.added, 1);
});

test('rubbish in either copy is skipped rather than stored', () => {
  const out = mergeRoster([null, eric(), undefined], [codey(), null]);
  assert.equal(out.rows.length, 2);
  assert.ok(out.rows.every(Boolean));
});

/* ── order ──────────────────────────────────────────────────────────────── */

test('ORDER FOLLOWS THE BROWSER, with survivors on the end', () => {
  /*
   * Somebody who has just sorted the list should see their order. A row they
   * could not have known about has no place in it, so it goes last rather
   * than somewhere arbitrary in the middle.
   */
  const stored = [eric(), codey()];
  const reordered = [{ ...codey(), payRate: 31 }];
  const out = mergeRoster(stored, reordered);
  assert.equal(out.rows[0].firstName, 'Codey', 'what the browser sent comes first');
  assert.equal(out.rows[1].firstName, 'ericerb555', 'the survivor is appended');
});

test('merging twice changes nothing the second time', () => {
  const stored = [eric(), codey()];
  const once = mergeRoster(stored, [eric()]).rows;
  const twice = mergeRoster(once, [eric()]).rows;
  assert.deepEqual(twice, once);
});

/* ── and the route uses it ───────────────────────────────────────────────── */

test('THE MERGE IS WIRED INTO /kv/set, not sitting beside it', () => {
  /*
   * Today's recurring fault: five things were correct and unreachable. A
   * merge nobody calls is the sixth.
   */
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
    .split('\r\n').join('\n');
  const route = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/kv/set'"),
    server.indexOf("app.get('/make-server-3eae23a6/kv/get'"),
  );
  assert.ok(route.length > 0, 'the kv/set route is gone — re-read this file');
  assert.match(route, /if \(isRosterKey\(key\)\) \{/, 'the route must check for a roster key');
  assert.match(route, /mergeRoster\(stored, value\)/, 'and merge rather than replace');

  /* EVERY OTHER KEY IS UNTOUCHED. This is a generic endpoint used by 113 keys
     and it stays one — the roster branch returns before the plain write. */
  assert.match(route, /await kv\.set\(key, value\);/,
    'the ordinary path has to survive');
  const plainAt = route.indexOf('await kv.set(key, value);');
  const rosterAt = route.indexOf('if (isRosterKey(key))');
  assert.ok(rosterAt > 0 && plainAt > rosterAt, 'the roster branch comes first and returns');
});

test('the access check still runs before anything is written', () => {
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
    .split('\r\n').join('\n');
  const route = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/kv/set'"),
    server.indexOf("app.get('/make-server-3eae23a6/kv/get'"),
  );
  const guardAt = route.indexOf('const refused = await requireKvAccess');
  const rosterAt = route.indexOf('if (isRosterKey(key))');
  assert.ok(guardAt > 0 && rosterAt > guardAt,
    'merging must not happen before the caller is allowed to write the key');
});
