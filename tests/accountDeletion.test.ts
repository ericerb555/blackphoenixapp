/**
 * DELETING YOUR OWN ACCOUNT — the most destructive thing in the server.
 *
 * Apple guideline 5.1.1(v) requires it: an app that creates accounts must
 * delete them from inside the app. CLAUDE.md §12 requires it be safe: this is
 * one real business with real customers in it and no second copy to practise
 * on. Those two are not in tension, but only because of the rules below, and
 * these tests are what hold them.
 *
 * The rule module is pure so it can be tested at all — `kv_store.tsx` cannot be
 * imported by the node test runner. The route in `auth.tsx` is the only thing
 * that writes, and the last four tests read its source for the properties that
 * cannot be expressed in a pure function: whose account it may touch, and in
 * what order it takes things apart.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  mayDeleteOwnAccount, confirmationIsRight, estimateFate, anonymised,
  planFor, planInWords, photoPrefixFor, CONFIRMATION_WORD,
} from '../supabase/functions/server/accountDeletion.ts';

const root = join(import.meta.dirname, '..');
const route = readFileSync(join(root, 'supabase/functions/server/auth.tsx'), 'utf8')
  .split('\r\n').join('\n');
const deleteRoute = route.slice(route.indexOf('authRouter.post("/make-server-3eae23a6/account/delete"'));

/* ── who may ─────────────────────────────────────────────────────────────── */

test('a customer may delete their own account', () => {
  assert.equal(mayDeleteOwnAccount(null).allowed, true);
  assert.equal(mayDeleteOwnAccount(undefined).allowed, true);
  assert.equal(mayDeleteOwnAccount('').allowed, true);
});

test('staff may not, and are not made to feel at fault', () => {
  /*
   * An owner deleting themselves from a phone would lock the business out of
   * its own platform. The refusal has to say what to do next, because somebody
   * who presses this has not done anything wrong.
   */
  for (const role of ['owner', 'admin', 'employee', 'manager']) {
    const verdict = mayDeleteOwnAccount(role);
    assert.equal(verdict.allowed, false, role);
    assert.match((verdict as any).reason, /staff account/);
    assert.match((verdict as any).reason, /Contact us/);
  }
});

/* ── the confirmation ────────────────────────────────────────────────────── */

test('the word has to be typed, and case is forgiven', () => {
  assert.equal(CONFIRMATION_WORD, 'DELETE');
  assert.equal(confirmationIsRight('DELETE'), true);
  assert.equal(confirmationIsRight(' delete '), true);
  for (const wrong of ['', 'yes', 'DELET', 'DELETE ME', null, undefined, true, 1]) {
    assert.equal(confirmationIsRight(wrong), false, String(wrong));
  }
});

/* ── what goes and what stays ────────────────────────────────────────────── */

test('an estimate that was only ever a price is deleted', () => {
  const fate = estimateFate({ id: 'est_1', cost: { low: 100, likely: 200, high: 300 } });
  assert.equal(fate.disposition, 'delete');
  assert.match(fate.why, /only ever a price/);
});

test('an estimate that became work is kept, whichever way it became work', () => {
  /*
   * Once money has moved or work is booked, the record is one party's copy of
   * an agreement between two. Deleting it on one party's say-so destroys the
   * other's copy, and "delete my account" must not be able to mean "delete the
   * invoice I owe you".
   */
  const cases: [string, any][] = [
    ['money paid', { depositPaidCents: 50_000 }],
    ['a payment intent', { stripePaymentIntentId: 'pi_123' }],
    ['a paid stamp', { paidAt: '2026-12-01T00:00:00Z' }],
    ['an invoice', { invoiceId: 'inv_1' }],
    ['an invoice number', { invoiceNumber: 'BP-1001' }],
    ['a job', { jobId: 'job_1' }],
    ['a booking', { scheduledFor: '2026-12-24T09:00:00Z' }],
    ['a signature', { signedAt: '2026-12-02T00:00:00Z' }],
  ];
  for (const [what, extra] of cases) {
    const fate = estimateFate({ id: 'est_x', ...extra });
    assert.equal(fate.disposition, 'retain', what);
    assert.ok(fate.why.length > 0, what);
  }
});

test('a zero deposit is not a payment', () => {
  /* `depositPaidCents: 0` is the normal state of an unpaid estimate; treating
     it as paid would retain everything and delete nothing. */
  assert.equal(estimateFate({ id: 'e', depositPaidCents: 0 }).disposition, 'delete');
  assert.equal(estimateFate({ id: 'e', depositPaid: 0 }).disposition, 'delete');
});

/* ── the person comes out of what is kept ────────────────────────────────── */

test('a retained record keeps the figures and loses the person', () => {
  const record = {
    id: 'est_9',
    cost: { low: 400, likely: 600, high: 900 },
    lines: [{ label: 'Labour', cost: 300 }],
    invoiceId: 'inv_2',
    customerEmail: 'someone@example.com',
    customerName: 'A Customer',
    customerPhone: '603-555-0100',
    signedName: 'A Customer',
    address: '1 Example Street',
    zip: '03054',
    notes: 'basement, back door',
    scope: 'everything but the bed',
    mediaRefs: ['storage://project-photos/uid/trash-estimate/1.jpg'],
    userId: 'uid-1',
  };
  const out = anonymised(record, '2026-12-20T00:00:00Z');

  /* What it is for. */
  assert.deepEqual(out.cost, record.cost);
  assert.deepEqual(out.lines, record.lines);
  assert.equal(out.invoiceId, 'inv_2');
  assert.equal(out.id, 'est_9');

  /* Who it was. */
  for (const gone of [
    'customerEmail', 'customerName', 'customerPhone', 'signedName',
    'address', 'zip', 'notes', 'scope', 'mediaRefs',
  ]) {
    assert.ok(!(gone in out), `${gone} survived anonymisation`);
  }
  assert.equal(out.userId, null);
  assert.equal(out.anonymisedAt, '2026-12-20T00:00:00Z');
  assert.match(out.anonymisedBecause, /deleted by its owner/);
});

test('the photographs go even from a record that is kept', () => {
  /* The line items and the reader's observations already say why the price was
     what it was. Photographs of the inside of a home are the most personal
     thing here and are not needed to keep the figures defensible. */
  const out = anonymised({ id: 'e', invoiceId: 'i', mediaRefs: ['storage://x'] }, 'now');
  assert.equal(out.mediaRefs, undefined);
});

/* ── the plan, and what the person is told ───────────────────────────────── */

test('the prefix cannot match a neighbouring account', () => {
  /*
   * Without the trailing slash, deleting `abc` would also match `abcdef` — one
   * customer's deletion taking another's photographs with it.
   */
  assert.equal(photoPrefixFor('abc'), 'abc/');
  assert.throws(() => photoPrefixFor(''), /needs an account id/);
  assert.throws(() => photoPrefixFor('   '), /needs an account id/);
});

test('the plan separates the two piles', () => {
  const plan = planFor('uid-1', [
    { id: 'a' },
    { id: 'b', invoiceId: 'inv' },
    { id: 'c' },
    { id: 'd', depositPaidCents: 1 },
    { /* no id at all */ },
  ]);
  assert.deepEqual(plan.deleting.map((f) => f.id), ['a', 'c']);
  assert.deepEqual(plan.retaining.map((f) => f.id), ['b', 'd']);
  assert.equal(plan.photoPrefix, 'uid-1/');
});

test('the words say what is kept and why, before anything happens', () => {
  const lines = planInWords(planFor('uid-1', [{ id: 'a' }, { id: 'b', invoiceId: 'inv' }]));
  const all = lines.join(' ');
  assert.match(all, /sign-in and your contact details will be removed/);
  assert.match(all, /1 estimate and the photographs/);
  assert.match(all, /1 record will be kept because it was invoiced/);
  assert.match(all, /Tax and accounting law/);
  assert.match(all, /cannot be undone/);
});

test('nothing to delete is said plainly rather than left blank', () => {
  const lines = planInWords(planFor('uid-1', []));
  assert.match(lines.join(' '), /no estimates to delete/);
});

/* ── the route: the properties a pure function cannot hold ───────────────── */

test('there is no parameter for whose account to delete', () => {
  /*
   * The id comes from the caller's own token and nowhere else, so deleting
   * somebody else's account is not a check that could be got wrong — it is a
   * request that cannot be expressed.
   */
  assert.match(deleteRoute, /const user = await callerFromToken\(c\);/);
  assert.ok(!/body\?\.(userId|accountId|email)/.test(deleteRoute),
    'the route reads an account identifier from the request body');
});

test('the route refuses before it reads the body', () => {
  const signedIn = deleteRoute.indexOf('Sign in required');
  const staffCheck = deleteRoute.indexOf('mayDeleteOwnAccount');
  const bodyRead = deleteRoute.indexOf('await c.req.json()');
  assert.ok(signedIn > 0 && staffCheck > signedIn, 'the staff check is not after the sign-in check');
  assert.ok(bodyRead > staffCheck, 'the body is read before the account is allowed to do this');
});

test('the sign-in is removed LAST', () => {
  /*
   * Every step before it is safe to repeat, so a failure half way through
   * leaves an account that can press the button again. Remove the sign-in
   * first and a failure afterwards strands data belonging to an account
   * nobody can authenticate as — which nobody can then ask to have removed.
   */
  const photos = deleteRoute.indexOf('project-photos');
  const estimates = deleteRoute.indexOf('kv.del(`estimate:');
  const authDelete = deleteRoute.indexOf('auth.admin.deleteUser');
  assert.ok(photos > 0 && estimates > photos, 'the estimates are not removed after the photographs');
  assert.ok(authDelete > estimates, 'the sign-in is removed before the data');
});

test('a half-finished deletion says so instead of claiming success', () => {
  assert.match(deleteRoute, /Your information was removed but the sign-in could not be/);
  assert.match(deleteRoute, /success: false/);
});

test('the route is reachable, and its preview is too', () => {
  assert.match(route, /authRouter\.get\("\/make-server-3eae23a6\/account\/deletion-preview"/);
  assert.match(route, /authRouter\.post\("\/make-server-3eae23a6\/account\/delete"/);
});

test('the policy and the app agree that this exists', () => {
  const policy = readFileSync(join(root, 'src/app/pages/PrivacyPolicy.tsx'), 'utf8');
  assert.match(policy, /Delete account/);
  const app = readFileSync(join(root, 'apps/junk/App.tsx'), 'utf8');
  assert.match(app, /Delete my account/);
  /* Typed, not a second button a thumb finds without reading. */
  assert.match(app, /Type \$\{word\} to confirm/);
});
