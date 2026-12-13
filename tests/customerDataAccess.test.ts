/**
 * WHO MAY READ CUSTOMER DATA.
 *
 * Eric's rule, 2026-11-29: "no customer data should ever be searchable or have
 * access by anyone other than owners and admins of this app."
 *
 * Working for the company is NOT the same permission as reading about the
 * people the company works for. A crew member clocks in, photographs a job,
 * transfers their own hours and surveys a deck; none of that needs the contact
 * book, the lead list or somebody else's file store.
 *
 * WHY THIS FILE EXISTS RATHER THAN A COMMENT
 *
 * The rule was already true in most places and false in a few, and the reason
 * was that "who works here" had SIX separate definitions on this server:
 *
 *   identity.ts        INTAKE_ADMIN_ROLES   6 roles   strict
 *   quotes.tsx         STAFF_ROLES          6 roles   strict (misnamed)
 *   trash-estimator    inline, three times  4 roles   strict
 *   trustedRole.ts     STAFF_ROLE_SET      13 roles   loose
 *   requireStaff.ts    STAFF_ROLES         11 roles   loose, and WRONG —
 *                                                    omitted platform_owner
 *                                                    and business_owner
 *   design-links.tsx   STAFF_ROLES          9 roles   loose
 *
 * Six lists mean a role means six things, and nobody can answer "can Dylan see
 * this?" without reading all six. The lists now live in one module with two
 * tiers, and these tests are what stop them drifting back apart.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  trustedRole, isTrustedStaff, isTrustedAdmin, STAFF_ROLE_SET, ADMIN_ROLE_SET,
} from '../supabase/functions/server/trustedRole.ts';
import { kvAccessAllowed } from '../supabase/functions/server/kvAccess.ts';

const as = (role: string) => ({ app_metadata: { role } });

/* ── the two tiers ───────────────────────────────────────────────────────── */

test('ADMIN IS A SUBSET OF STAFF', () => {
  /*
   * The tiers are only meaningful while this holds. If an admin role were
   * missing from the staff set, an owner would be refused by the company-tool
   * guards while being admitted by the customer-data ones — which is precisely
   * the bug `requireStaff.ts` carried: its private copy omitted
   * `platform_owner` and `business_owner`.
   */
  for (const role of ADMIN_ROLE_SET) {
    assert.ok(STAFF_ROLE_SET.has(role), `${role} may read customer data but does not count as staff`);
  }
});

test('the admin tier is strictly smaller — otherwise it is decorative', () => {
  assert.ok(ADMIN_ROLE_SET.size < STAFF_ROLE_SET.size);
});

test('owners and admins may read customer data', () => {
  for (const role of ['owner', 'platform_owner', 'business_owner', 'admin', 'master_admin']) {
    assert.equal(isTrustedAdmin(as(role)), true, role);
    assert.equal(isTrustedStaff(as(role)), true, role);
  }
});

test('A CREW ROLE WORKS HERE AND STILL MAY NOT READ CUSTOMER DATA', () => {
  /*
   * This is the rule itself. `employee` is the one non-owner company role that
   * exists in production, so this test is about a real account rather than a
   * hypothetical one.
   */
  for (const role of ['employee', 'staff', 'project_manager', 'estimator', 'office']) {
    assert.equal(isTrustedStaff(as(role)), true, `${role} should still be able to do their job`);
    assert.equal(isTrustedAdmin(as(role)), false, `${role} MUST NOT reach customer records`);
  }
});

test('a portal guest is neither', () => {
  for (const role of ['customer', 'vendor', 'tenant', 'landlord', 'subcontractor', 'investor']) {
    assert.equal(isTrustedStaff(as(role)), false, role);
    assert.equal(isTrustedAdmin(as(role)), false, role);
  }
});

test('no role at all is no access', () => {
  for (const user of [null, undefined, {}, { app_metadata: {} }, as('')] as any[]) {
    assert.equal(isTrustedStaff(user), false);
    assert.equal(isTrustedAdmin(user), false);
  }
});

/* ── where authority is read from ────────────────────────────────────────── */

test('AUTHORITY NEVER COMES FROM user_metadata', () => {
  /*
   * The browser can write `user_metadata` with `supabase.auth.updateUser`, and
   * the landlord portal already does to change a display name. A customer who
   * names themselves an owner there must still be a customer here.
   */
  const liar = { app_metadata: { role: 'customer' }, user_metadata: { role: 'owner' } };
  assert.equal(trustedRole(liar), 'customer');
  assert.equal(isTrustedAdmin(liar), false);

  const onlyClaimed = { user_metadata: { role: 'master_admin' } };
  assert.equal(isTrustedAdmin(onlyClaimed), false, 'a claimed role decides nothing');
  assert.equal(isTrustedStaff(onlyClaimed), false);
});

test('spelling is normalised, so one role is not two', () => {
  for (const spelling of ['Master Admin', 'master-admin', 'MASTER_ADMIN']) {
    assert.equal(trustedRole(as(spelling)), 'master_admin', spelling);
    assert.equal(isTrustedAdmin(as(spelling)), true, spelling);
  }
});

test('surrounding whitespace fails closed rather than being tidied away', () => {
  /*
   * `trustedRole` turns whitespace into underscores instead of trimming, so a
   * padded value becomes `_master_admin_` and matches nothing. That is the safe
   * direction and worth pinning: the alternative reading — that a guard should
   * be generous about what it accepts as an admin role — is how a near-miss
   * becomes a match. The value is written by this server with the service key,
   * so a padded one is a bug upstream, and failing closed is how it gets found.
   */
  assert.equal(trustedRole(as(' master admin ')), '_master_admin_');
  assert.equal(isTrustedAdmin(as(' owner ')), false);
});

test('accountType is honoured where role is absent', () => {
  // Older accounts carry the value under the other key; both paths are live.
  assert.equal(isTrustedAdmin({ app_metadata: { accountType: 'owner' } }), true);
  assert.equal(isTrustedAdmin({ app_metadata: { accountType: 'employee' } }), false);
});

/* ── the sets themselves ─────────────────────────────────────────────────── */

test('no crew role has crept into the admin set', () => {
  /*
   * Named explicitly rather than counted, because the failure mode worth
   * catching is somebody widening the admin set to fix an empty screen. The
   * fix for an empty screen is to promote the account, not the role.
   */
  for (const role of ['employee', 'staff', 'estimator', 'project_manager', 'office',
                      'customer', 'vendor', 'tenant', 'subcontractor']) {
    assert.equal(ADMIN_ROLE_SET.has(role), false, `${role} must not be in ADMIN_ROLE_SET`);
  }
});

test('management is the one judgement call, and it is deliberate', () => {
  /*
   * "Owners and admins" taken literally would exclude `management`, which has
   * been in the admin set since before the rule and gates the financial routes
   * through `INTAKE_ADMIN_ROLES`. It is kept because removing it would narrow
   * access that already exists, and no account holds it — so it is a decision
   * Eric can take with nothing breaking either way. Asserted so the choice is
   * visible rather than incidental.
   */
  assert.equal(ADMIN_ROLE_SET.has('management'), true);
});

/* ── the generic kv store answers to the same tier ───────────────────────── */

test('THE KV ROUTES FOLLOW ADMIN, NOT STAFF', () => {
  /*
   * `/kv/get`, `/kv/set`, `/kv/get-by-prefix` and `/kv/delete` take a
   * free-text key and reach every record in the store. Their guards used to
   * admit `STAFF_VIEW_ROLES` — `employee` included — so a crew login could
   * read the whole quote ledger and every pay rate. Fixed 2026-12-12.
   *
   * This asserts the COMPOSITION the route performs: resolve the actor's tier
   * with `isTrustedAdmin`, then ask `kvAccessAllowed`. Testing the two halves
   * separately is what let them disagree, which is the same failure this file
   * exists to prevent one tier down.
   */
  const asksFor = (role: string, scope: 'key' | 'scan') => kvAccessAllowed({
    admin: isTrustedAdmin(as(role)),
    scope,
    key: 'hr_employees_somebody-elses-id',
    userId: 'my-id',
    email: 'me@theblackphoenixcompany.com',
  });

  for (const role of STAFF_ROLE_SET) {
    const mayRead = ADMIN_ROLE_SET.has(role);
    assert.equal(asksFor(role, 'key'), mayRead,
      `${role} is ${mayRead ? 'refused' : 'allowed'} another account's kv record`);
    assert.equal(asksFor(role, 'scan'), mayRead,
      `${role} is ${mayRead ? 'refused' : 'allowed'} a kv prefix scan`);
  }

  // And the rule stated plainly, for the role this went wrong for.
  assert.equal(asksFor('employee', 'key'), false);
  assert.equal(asksFor('owner', 'key'), true);
});
