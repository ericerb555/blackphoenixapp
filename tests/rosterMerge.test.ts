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
  isRosterKey, rowKeyOf, mergeRoster, reconcilePayrollRow, reconcilerFor,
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
  /*
   * This list kept shrinking as more lists were protected — `hr_employees`
   * first, then `customer_portal_clients` and `media_library_items`, then
   * `hr_payroll`, and `companies` with `bp_properties` on 2026-12-19, which
   * finished the audit. What is left is what should never be merged: a record
   * that is not a list, a near-miss key name, and nothing at all.
   */
  for (const key of ['quote:abc', 'hr_payrollX', 'companiesX', '', null, undefined]) {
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
  /* Three arguments now: the removed list is what separates a deletion from a
     stale array, and asserting the two-arg form would pass while deleting an
     employee silently failed. */
  /*
   * Four arguments now. The last is the per-list rule — payroll needs one
   * because a paid run must never read as a draft again — and pinning the
   * three-arg form would pass while that rule was never handed in.
   */
  assert.match(route, /mergeRoster\(stored, value, removedIds, reconcilerFor\(key\) \|\| undefined\)/,
    'merge, honour an explicit removal, and apply the per-list rule');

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

/* ── deleting somebody, which the merge nearly made impossible ───────────── */

test('DELETING AN EMPLOYEE STILL WORKS — the half I missed', () => {
  /*
   * Found by auditing the saveDual keys an hour after the merge shipped.
   * `deleteEmp` filters a row out of React state and saves the array, so a
   * deleted employee is simply ABSENT — indistinguishable from one the
   * browser never knew about. The merge kept both, so deleting an employee
   * silently failed: confirm the dialog, watch the row vanish, reload, and
   * there they are again.
   *
   * The server cannot resolve that on its own. Only the client knows which it
   * meant, so the client says.
   */
  const stored = [eric(), codey()];

  /* Without the list: Codey survives, which is the bug. */
  assert.equal(mergeRoster(stored, [eric()]).rows.length, 2);

  /* With it: he goes. */
  const out = mergeRoster(stored, [eric()], [codey().id]);
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].firstName, 'ericerb555');
});

test('a deletion and a stale array can happen at once', () => {
  /*
   * The case that makes this worth doing properly: somebody deletes Dylan on
   * a screen that loaded before Codey was hired. Dylan must go and Codey must
   * stay, and only the removed list separates them.
   */
  const dylan = { id: 'd1', firstName: 'Dylan', lastName: 'Erb', payRate: 25 };
  const stored = [eric(), dylan, codey()];
  const out = mergeRoster(stored, [eric()], ['d1']);

  assert.deepEqual(out.rows.map((r) => r.firstName), ['ericerb555', 'Codey']);
  assert.equal(out.kept, 1, 'Codey was kept because nobody removed him');
});

test('deleting the last employee empties the roster', () => {
  /* An empty array is not a delete-all, but an explicit removal is honoured
     even then — otherwise the last row on the roster could never go. */
  const out = mergeRoster([codey()], [], [codey().id]);
  assert.deepEqual(out.rows, []);
});

test('an empty array with nothing removed still protects everybody', () => {
  /* The mount-time save from a screen whose load failed. */
  const out = mergeRoster([eric(), codey()], [], []);
  assert.equal(out.rows.length, 2);
});

test('a removed id that is not there changes nothing', () => {
  const out = mergeRoster([eric(), codey()], [eric(), codey()], ['nobody']);
  assert.equal(out.rows.length, 2);
});

test('rubbish in the removed list is ignored, not treated as a match', () => {
  /* An empty string must never match a row with no id, or every unidentified
     row would be deleted by any save that carried a blank. */
  const noId = { firstName: 'Hand', lastName: 'Typed' };
  const out = mergeRoster([eric(), noId], [eric()], [null, '', undefined, 0]);
  assert.equal(out.rows.length, 2, JSON.stringify(out.rows));
});

test('THE SCREEN SENDS WHAT IT DELETED, and the route passes it on', () => {
  const hub = readFileSync('src/app/pages/HREmployeeHub.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(hub, /removedIds\.current = \[\.\.\.removedIds\.current, id\]/,
    'deleteEmp has to record the id before the state change');
  assert.match(hub, /saveDual\('hr_employees', employees, removed\.length/,
    'and the save has to carry it');

  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  assert.match(server, /const \{ key, value, removedIds \} = await c\.req\.json\(\)/);
  assert.match(server, /mergeRoster\(stored, value, removedIds, reconcilerFor\(key\)/);
});

/* ── the other two lists, added on "we are getting rid of bugs its a must" ── */

test('EVERY MERGED LIST IS COVERED, and nothing else is', () => {
  for (const list of ['hr_employees', 'customer_portal_clients',
    'media_library_items', 'hr_payroll']) {
    assert.equal(isRosterKey(list), true, list);
    assert.equal(isRosterKey(`${list}_1a9f3ae4-0d46-4824-8d13-05c2193ca5e9`), true, `${list} suffixed`);
  }
  /*
   * `companies` and `bp_properties` JOINED on 2026-12-19, which finishes the
   * audit. Never the settings objects — last-write-wins on one of those loses
   * a field, not a record — and never a near-miss key name.
   */
  for (const key of ['companies', 'companies_abc', 'bp_properties', 'bp_properties_abc']) {
    assert.equal(isRosterKey(key), true, key);
  }
  for (const key of ['service_area_settings_x', 'bp_pai_profile', 'company_data_backup',
    'media_library', 'hr_employeesX', 'companiesX', 'bp_propertiesX']) {
    assert.equal(isRosterKey(key), false, key);
  }
});

test('DELETING A COMPANY REPORTS THE ID, because the merge would keep it', () => {
  /*
   * `companies` is merged from 2026-12-19, so an absent row reads as "I never
   * knew about it". `deleteCompany` is the only path that genuinely removes
   * one, and only the client knows which it meant.
   */
  const store = readFileSync('src/app/lib/simpleCompanyStore.ts', 'utf8')
    .split('\r\n').join('\n');
  assert.match(store, /await saveCompanies\(filtered, userId, \[companyId\]\);/,
    'the delete has to name what it removed');
  assert.match(store, /saveDual\('companies', companies, removedIds\?\.length \? \{ removedIds \} : undefined\)/,
    'and the save has to carry it');
});

test('a property cannot be deleted, so absence is always stale', () => {
  /*
   * `PropertyRevenueHub` adds (`saveProperties([...properties, np])`) and
   * updates (`.map`) and has no delete path — checked, not assumed, the same
   * way the portal clients were. If one appears, this list needs `removedIds`
   * like the companies above.
   */
  const hub = readFileSync('src/app/pages/PropertyRevenueHub.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.ok(
    !/saveProperties\(properties\.filter|removeProperty|deleteProperty/.test(hub),
    'a delete path appeared — bp_properties now needs removedIds',
  );
});

test('a customer portal client cannot be deleted, so absence is always stale', () => {
  /*
   * `CustomerPortal.tsx` has no delete path at all — checked, not assumed —
   * which is why this list needs no removal list. Every absent row is a stale
   * array, and losing one takes a customer's portal access.
   */
  const portal = readFileSync('src/app/pages/CustomerPortal.tsx', 'utf8');
  assert.ok(!/removeClient|deleteClient|save\(clients\.filter/.test(portal),
    'a delete path appeared — this list now needs removedIds like the others');
});

test('THE MEDIA LIBRARY REPORTS ITS DELETIONS', () => {
  const lib = readFileSync('src/app/components/MediaLibraryManager.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(lib, /removedMediaIds\.current = \[\.\.\.removedMediaIds\.current, \.\.\.selectedItems\]/,
    'deleting has to record the ids before the state change');
  assert.match(lib, /removed\.length \? \{ removedIds: removed \} : undefined/,
    'and the save has to carry them');
});

test('DELETING THE LAST MEDIA ITEM NOW PERSISTS', () => {
  /*
   * The save effect was guarded `if (mediaItems.length > 0)`, so emptying the
   * library skipped the write entirely: the list cleared on screen and a
   * reload brought everything back. The guard existed to stop an empty array
   * wiping the library, which the server now handles properly.
   */
  const lib = readFileSync('src/app/components/MediaLibraryManager.tsx', 'utf8')
    .split('\r\n').join('\n');
  const effect = lib.slice(lib.indexOf('const removedMediaIds'), lib.indexOf('}, [mediaItems]);'));
  assert.ok(!/if \(mediaItems\.length > 0\)/.test(effect),
    'the empty-list guard has to go, or the last deletion never saves');
});

test('saveDual can carry the removal list at all', () => {
  const db = readFileSync('src/app/lib/database.ts', 'utf8');
  assert.match(db, /extra\?: Record<string, unknown>/, 'saveDual needs the extra body');
  assert.match(db, /JSON\.stringify\(\{ key: userKey, value, \.\.\.\(extra \|\| \{\}\) \}\)/,
    'and it has to reach the request');
});

/* ── payroll: money records, and a status that only goes forward ─────────── */

/** A run in each stage, in the shape HREmployeeHub stores. */
const run = (id, status) => ({
  id, periodStart: '2026-11-16', periodEnd: '2026-11-30',
  status, totalGross: 4200, employeeCount: 2,
});

test('hr_payroll is merged, and gets the payroll rule', () => {
  assert.equal(isRosterKey('hr_payroll'), true);
  assert.equal(isRosterKey('hr_payroll_1a9f3ae4-0d46-4824-8d13-05c2193ca5e9'), true);
  assert.ok(reconcilerFor('hr_payroll'), 'payroll needs a per-row rule');
  assert.ok(reconcilerFor('hr_payroll_abc'), 'under any owner suffix');
  assert.equal(reconcilerFor('hr_employees'), null, 'an employee edit is just a change');
  assert.equal(reconcilerFor('media_library_items'), null);
});

test('A PAID RUN NEVER READS AS A DRAFT AGAIN', () => {
  /*
   * The case merge-by-id does not fix on its own. Two tabs: one marks a run
   * paid, the other is still showing it as a draft and saves for an
   * unrelated reason. "The incoming row wins" would revert it.
   */
  const kept = reconcilePayrollRow(run('r1', 'draft'), run('r1', 'paid'));
  assert.equal(kept.status, 'paid');
  assert.equal(kept.statusHeldFrom, 'draft', 'and it says what was refused');
});

test('but a run that moves FORWARD is honoured', () => {
  assert.equal(reconcilePayrollRow(run('r1', 'approved'), run('r1', 'draft')).status, 'approved');
  assert.equal(reconcilePayrollRow(run('r1', 'paid'), run('r1', 'approved')).status, 'paid');
  assert.equal(reconcilePayrollRow(run('r1', 'paid'), run('r1', 'draft')).status, 'paid');
});

test('the same stage twice changes nothing', () => {
  const out = reconcilePayrollRow(run('r1', 'approved'), run('r1', 'approved'));
  assert.equal(out.status, 'approved');
  assert.equal(out.statusHeldFrom, undefined, 'nothing was refused, so nothing is recorded');
});

test('A STATUS NOBODY RECOGNISES NEVER BEATS ONE THAT IS KNOWN', () => {
  /* Both directions: an unknown incoming status loses to a real stored one,
     and an unknown STORED status does not block a real incoming one. */
  assert.equal(reconcilePayrollRow(run('r1', 'nonsense'), run('r1', 'paid')).status, 'paid');
  assert.equal(reconcilePayrollRow(run('r1', 'draft'), run('r1', 'nonsense')).status, 'draft');
  assert.equal(reconcilePayrollRow(run('r1', ''), run('r1', 'approved')).status, 'approved');
});

test('the rest of the incoming row still wins', () => {
  /* Only the status is held back. A corrected gross total or employee count
     is an edit like any other. */
  const incoming = { ...run('r1', 'draft'), totalGross: 4350, employeeCount: 3 };
  const out = reconcilePayrollRow(incoming, run('r1', 'paid'));
  assert.equal(out.totalGross, 4350);
  assert.equal(out.employeeCount, 3);
  assert.equal(out.status, 'paid');
});

test('A STALE TAB CANNOT UNDO A PAID RUN THROUGH THE MERGE EITHER', () => {
  /* End to end: the stored list has r1 paid and r2 which the browser has
     never seen; the browser sends r1 as a draft plus a new r3. */
  const stored = [run('r1', 'paid'), run('r2', 'approved')];
  const incoming = [run('r1', 'draft'), run('r3', 'draft')];

  const out = mergeRoster(stored, incoming, undefined, reconcilePayrollRow);
  const byId = Object.fromEntries(out.rows.map((r) => [r.id, r.status]));
  assert.equal(byId.r1, 'paid', 'the paid run stays paid');
  assert.equal(byId.r2, 'approved', 'the unseen run survives');
  assert.equal(byId.r3, 'draft', 'the new run is added');
  assert.equal(out.rows.length, 3);
});

test('THE BROWSER NO LONGER DECIDES WHERE A PAYROLL RUN HAS GOT TO', () => {
  /*
   * This test used to check that `setPayroll` never filtered, because a list
   * that can delete needs the `removedIds` treatment. That question is moot
   * as of 2026-12-12: a run is a server record under
   * `payroll_run:<periodStart>`, and the browser neither stores the list nor
   * moves a status.
   *
   * The invariant is now stronger, so it is asserted instead. `Approve` and
   * `Mark Paid` used to be `setPayroll(prev => prev.map(...))` and nothing
   * else — the status of a payment run lived in whichever browser pressed the
   * button, and `saveDual` wrote the whole array back on every render, which
   * is how a paid run could become a draft again.
   */
  /* Stripped of comments, because the notes recording what this screen USED to
     do name the very calls these assertions look for. */
  const hub = readFileSync('src/app/pages/HREmployeeHub.tsx', 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  // No local status writing, under any spelling.
  assert.ok(!/status: 'approved'/.test(hub) && !/status: 'paid'/.test(hub),
    'the screen is setting a run status itself again');
  // And the list is not persisted from the browser at all.
  assert.ok(!/saveDual\('hr_payroll'/.test(hub),
    'the screen is writing hr_payroll again — the run record is the server\'s');

  // A move is a request, and the route owns the ladder.
  assert.match(hub, /\/payroll-runs\/\$\{encodeURIComponent\(startKey\)\}/);
  assert.match(hub, /body: JSON\.stringify\(status \? \{ status \} : \{\}\)/);

  /* `reconcilerFor('hr_payroll')` stays, and so do its tests above: an old
     browser can still post that key, and the merge is what refuses to let it
     drag a paid run backwards. */
  const merge = readFileSync('supabase/functions/server/rosterMerge.ts', 'utf8');
  assert.match(merge, /name === 'hr_payroll'/);
});

test('the route hands the per-list rule in', () => {
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  assert.match(server, /mergeRoster\(stored, value, removedIds, reconcilerFor\(key\) \|\| undefined\)/);
});
