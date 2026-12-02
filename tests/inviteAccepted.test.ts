/**
 * An invite accepted must not read as a stranger signing up.
 *
 * Eric, 2026-12-01: "it should say accepted and it should pop up on the
 * unified dash." The notification he actually got, measured from
 * `staff_notification_log:1796068564140_8lh7ng`, said "Portal activated".
 *
 * The self-serve wording is pinned here character for character, because the
 * risk in this change is not the new sentence — it is quietly altering a
 * working notification that somebody else's flow depends on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOwnerInvite, portalLabel, activationNotice,
} from '../supabase/functions/server/inviteAccepted.ts';

const AT = new Date('2026-11-30T19:56:04.174Z');

/* ── which invites are an owner's ─────────────────────────────────────────── */

test('the application id says who started it', () => {
  // The three shapes actually in production on 2026-12-01.
  assert.equal(isOwnerInvite('OWNER-INVITE-ce3b74d3-f77e-4310-87e9-aa1ae10fef8a'), true);
  assert.equal(isOwnerInvite('OWNER-SELF-employee'), false);
  assert.equal(isOwnerInvite('ef0f6418-579d-430d-a56d-fed4cf74df64'), false);
});

test("Eric's own eleven portal accounts are not invitations he is waiting on", () => {
  for (const portal of [
    'employee', 'customer', 'vendor', 'investor', 'landlord', 'tenant',
    'advertiser', 'condo_manager', 'property_manager', 'subcontractor',
    'territory_owner',
  ]) {
    assert.equal(isOwnerInvite(`OWNER-SELF-${portal}`), false, portal);
  }
});

test('absent, blank and rubbish are not owner invites', () => {
  for (const v of [null, undefined, '', '   ', 0, {}, [], 'owner-invite', 'OWNER-INVITED-x']) {
    assert.equal(isOwnerInvite(v as any), false, JSON.stringify(v));
  }
  /*
   * The trailing hyphen is part of the prefix on purpose. A bare
   * 'owner-invite' with no id is not an application id, and `OWNER-INVITED-x`
   * is a different word — matching either would be matching on a substring.
   */
  assert.equal(isOwnerInvite('owner-invite-abc'), true, 'case does not matter');
});

/* ── the portal, in words ─────────────────────────────────────────────────── */

test('a portal type reads as words', () => {
  assert.equal(portalLabel('employee'), 'Employee');
  assert.equal(portalLabel('condo_manager'), 'Condo manager');
  assert.equal(portalLabel('territory-owner'), 'Territory owner');
  assert.equal(portalLabel(''), '—');
  assert.equal(portalLabel(null), '—');
});

/* ── the self-serve notice, pinned ───────────────────────────────────────── */

test('A SELF-SERVE SIGN-UP IS WORDED EXACTLY AS IT WAS', () => {
  const notice = activationNotice({
    email: 'Someone@Example.com',
    portalType: 'customer',
    applicationId: 'ef0f6418-579d-430d-a56d-fed4cf74df64',
    at: AT,
  });
  assert.equal(notice.subject, 'Portal activated: someone@example.com');
  assert.equal(notice.heading, '👤 Portal account activated');
  assert.equal(notice.ctaLabel, 'View in User Management');
  assert.equal(notice.ctaPath, '/user-management');
  assert.equal(notice.dedupeKey, 'signup_activation:someone@example.com');
  assert.deepEqual(notice.rows, [
    ['Email', 'someone@example.com'],
    ['Portal', 'customer'],
    ['Application ID', 'ef0f6418-579d-430d-a56d-fed4cf74df64'],
    ['Activated', AT.toLocaleString('en-US')],
  ]);
});

/* ── the accepted notice ─────────────────────────────────────────────────── */

test("CODEY'S NOTIFICATION, the one Eric should have got", () => {
  const notice = activationNotice({
    email: 'codey.parsons@yahoo.com',
    portalType: 'employee',
    applicationId: 'OWNER-INVITE-ce3b74d3-f77e-4310-87e9-aa1ae10fef8a',
    invitedBy: 'ericerb555@proton.me',
    name: 'Codey Parsons',
    at: AT,
  });

  assert.equal(notice.subject, 'Invite accepted: Codey Parsons — employee portal');
  assert.equal(notice.heading, '✅ Invite accepted');
  assert.match(notice.rows[0][1], /Codey Parsons \(codey\.parsons@yahoo\.com\)/);

  const labels = notice.rows.map((r) => r[0]);
  assert.deepEqual(labels, ['Who', 'Portal', 'Invited by', 'Accepted', 'Next', 'Application ID']);

  // The step that did not happen, named in the message.
  const next = notice.rows.find((r) => r[0] === 'Next')?.[1] || '';
  assert.match(next, /employee roster/);

  // And the button goes where the work is, not where the record is.
  assert.equal(notice.ctaLabel, 'Add to the team');
  assert.equal(notice.ctaPath, '/hr-employee-hub');
});

test('the dedupe key does not change, so his email cannot send twice', () => {
  /*
   * His dedupe record already exists in production as
   * `staff_notify_dedupe:signup_activation:codey.parsons@yahoo.com`. A new
   * prefix would be a new key, which would let the notification fire again
   * the next time anything touches that account.
   */
  const invited = activationNotice({
    email: 'codey.parsons@yahoo.com',
    applicationId: 'OWNER-INVITE-ce3b74d3',
    at: AT,
  });
  const selfServe = activationNotice({
    email: 'codey.parsons@yahoo.com',
    applicationId: 'whatever',
    at: AT,
  });
  assert.equal(invited.dedupeKey, 'signup_activation:codey.parsons@yahoo.com');
  assert.equal(invited.dedupeKey, selfServe.dedupeKey);
});

test('a non-employee invite is still an acceptance, without the roster line', () => {
  // Sherry Ducharme, customer portal, OWNER-INVITE-ec85679b…, active.
  const notice = activationNotice({
    email: 'sherry_ducharme@yahoo.com',
    portalType: 'customer',
    applicationId: 'OWNER-INVITE-ec85679b-a396-487f-8fa6-1d7008049fc3',
    name: 'Sherry Ducharme',
    at: AT,
  });
  assert.equal(notice.heading, '✅ Invite accepted');
  assert.equal(notice.subject, 'Invite accepted: Sherry Ducharme — customer portal');
  assert.ok(!notice.rows.some((r) => r[0] === 'Next'), 'no roster step for a customer');
  assert.equal(notice.ctaPath, '/user-management');
});

test('no name, and it falls back to the address rather than printing nothing', () => {
  const notice = activationNotice({
    email: 'nameless@example.com',
    portalType: 'employee',
    applicationId: 'OWNER-INVITE-abc',
    at: AT,
  });
  assert.equal(notice.subject, 'Invite accepted: nameless@example.com — employee portal');
  assert.deepEqual(notice.rows[0], ['Who', 'nameless@example.com']);
  // And no empty "Invited by" row when nothing recorded who sent it.
  assert.ok(!notice.rows.some((r) => r[0] === 'Invited by'));
});
