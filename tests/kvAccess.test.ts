/**
 * THE GENERIC KV ROUTES, AND THE TIER THAT GUARDS THEM.
 *
 * `/kv/get`, `/kv/set`, `/kv/get-by-prefix` and `/kv/delete` take a free-text
 * key or prefix and reach every record in the store. Until 2026-12-12 their
 * guards admitted `STAFF_VIEW_ROLES`, which contains `employee`, so a crew
 * login could read and write any of it — every pay rate under
 * `?prefix=hr_employees_`, the quote ledger under `?prefix=quote:`.
 *
 * It went unnoticed because the decision lived inside `index.tsx`, which is a
 * Deno server entry: importing it runs a server, so no test could reach it.
 * Four routes over the whole store, and no coverage. That is why
 * `kvAccess.ts` exists as a separate module, and why this file exists.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kvAccessAllowed, kvOwnKey, KV_GUEST_PREFIXES,
} from '../supabase/functions/server/kvAccess.ts';

const ME = 'a1b2c3d4-0000-0000-0000-00000000aaaa';
const SOMEBODY_ELSE = 'f9f9f9f9-1111-1111-1111-1111111111ff';
const MY_EMAIL = 'crew@theblackphoenixcompany.com';

/** A non-admin asking for one named key. What `/kv/get` and `/kv/set` do. */
const crew = (key: string) =>
  kvAccessAllowed({ admin: false, scope: 'key', key, userId: ME, email: MY_EMAIL });

/* ── the hole that was here ──────────────────────────────────────────────── */

test('a crew login cannot read another account’s records', () => {
  /*
   * The roster is the one that mattered: `hr_employees_<owner id>` holds every
   * name, pay rate and bill rate in the company, and `/kv/set` carried the
   * same guard — so the same account could also write it. `mergeRoster` stops
   * a stale array DELETING a colleague; it deliberately lets a real edit win,
   * so it never stood in the way of an edit to a pay rate.
   */
  assert.equal(crew(`hr_employees_${SOMEBODY_ELSE}`), false);
  assert.equal(crew(`hr_payroll_${SOMEBODY_ELSE}`), false);
  assert.equal(crew('quote:Q-10481'), false);
  assert.equal(crew('pipeline_WR-2291'), false);
  assert.equal(crew('customer_membership:someone.else@example.com'), false);
});

test('a crew login cannot scan, whatever the prefix', () => {
  /*
   * Naming one key you already know is a different act from asking for a book
   * you have not seen. Nothing in `src/` has ever called a scan, so refusing
   * every non-admin costs no screen.
   */
  for (const prefix of ['hr_employees_', 'quote:', 'pipeline_', '']) {
    assert.equal(
      kvAccessAllowed({ admin: false, scope: 'scan', key: prefix, userId: ME, email: MY_EMAIL }),
      false,
      `a non-admin was allowed to scan ${prefix || '(everything)'}`,
    );
  }
});

/* ── what a non-admin keeps ──────────────────────────────────────────────── */

test('a crew login keeps its own records', () => {
  /*
   * This is the half that must not break. Every `loadDual`/`saveDual` call a
   * non-admin makes names a `<key>_<userId>` of their own — that is the whole
   * of their access to this store, and it still works.
   */
  assert.equal(crew(`hr_employees_${ME}`), true);
  assert.equal(crew(`media_library_items_${ME}`), true);
  assert.equal(crew(`customer_membership:${MY_EMAIL}`), true);
  assert.equal(crew(`customer_membership:${MY_EMAIL.toUpperCase()}`), true);
});

test('an empty or unowned key shape is refused rather than guessed at', () => {
  assert.equal(crew(''), false);
  assert.equal(crew('hr_employees'), false);           // the unsuffixed shared list
  assert.equal(crew(`hr_employees_${ME}_extra`), false); // suffix must END the key
  assert.equal(
    kvAccessAllowed({ admin: false, scope: 'key', key: `x_${ME}`, userId: '', email: '' }),
    false,
    'a caller with no identity matched a key by its shape alone',
  );
});

/* ── what an administrator keeps ─────────────────────────────────────────── */

test('an administrator keeps the general capability', () => {
  for (const scope of ['key', 'scan'] as const) {
    assert.equal(
      kvAccessAllowed({ admin: true, scope, key: `hr_employees_${SOMEBODY_ELSE}`, userId: ME, email: MY_EMAIL }),
      true,
      `an administrator was refused a ${scope}`,
    );
  }
});

/* ── the guest allowlist ─────────────────────────────────────────────────── */

test('the guest prefix allowlist is empty, and that is the point', () => {
  /*
   * `pipeline:` and `pipeline_` used to be on it so a customer's work request
   * could hand off to `AdminAlertsPanel`. A prefix match is not scoped to the
   * caller's own row, so it let one customer overwrite another's pipeline
   * item — its stage, its contact details, its quote total. The server writes
   * that record now.
   *
   * Asserted so that putting a prefix back is a deliberate act with a failing
   * test in front of it, rather than a quick fix for an empty screen.
   */
  assert.deepEqual(KV_GUEST_PREFIXES, []);
  assert.equal(kvOwnKey('pipeline_WR-2291', ME, MY_EMAIL), false);
});
