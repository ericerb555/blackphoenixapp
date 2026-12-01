/**
 * A portal for every paying customer, built after the money rather than before.
 *
 * Eric, 2026-12-01: *"so when we send a request for a new customer they will
 * need to create a portal then pay or when they are filling out the payment
 * details it creating an account at the same time?"* — then *"go"* on the
 * recommendation. Plan: tasks/customer-portal-on-payment-plan.md.
 *
 * NEITHER, AND THE SECOND IS IMPOSSIBLE. The card form is Stripe Checkout on
 * Stripe's domain, so there is no field of ours on it to collect a password
 * into. And a password invented before anybody has paid is a step in front of
 * the money, which is the whole reason the quote link exists.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. it hangs off the settlement and nowhere else, so "they have paid" has
 *      one definition
 *   2. an existing account is never re-invited — that reads as phishing
 *   3. once only, however many draws follow
 *   4. it can never fail a settled payment
 *   5. the office gets the link, because the email is the half that fails
 *   6. a paying homeowner is not handed a subscription entitlement
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = strip(read('supabase/functions/server/index.tsx'));
/* The shared core both callers use. */
const helper = server.slice(
  server.indexOf('async function inviteToCustomerPortal('),
  server.indexOf('async function invitePayerToPortal('),
);
/* The automatic caller, and the staff route that can do what it must not. */
const payerPath = server.slice(
  server.indexOf('async function invitePayerToPortal('),
  server.indexOf("app.post('/make-server-3eae23a6/customers/invite-portal'"),
);
const staffRoute = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/customers/invite-portal'"),
  server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"),
);

test('the invite exists, and hangs off the settlement', () => {
  assert.ok(helper.length > 600, 'the shared core is not there');

  /* One trigger. A second definition of "they have paid" is how two systems
     disagree about whether somebody owes money. */
  assert.equal(
    (server.match(/invitePayerToPortal\(/g) || []).length,
    2,
    'the invite is called from somewhere other than the one settlement point (or not at all)',
  );
  const confirmRoute = server.slice(server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"));
  assert.match(confirmRoute.slice(0, 4000), /await invitePayerToPortal\(payment\)/);
});

test('it runs after the receipt, which is what the customer is waiting for', () => {
  const confirm = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"),
    server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'") + 4000,
  );
  const receiptAt = confirm.indexOf('await sendPaymentReceipt(payment)');
  const inviteAt = confirm.indexOf('invitePayerToPortal(payment)');
  assert.ok(receiptAt > 0 && inviteAt > 0, 'one of the two calls moved');
  assert.ok(receiptAt < inviteAt, 'the invite runs before the receipt, so a failing invite delays it');
});

test('an invite can never fail a settled payment', () => {
  const confirm = server.slice(server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"));
  const window = confirm.slice(0, 4000);
  assert.match(window, /try \{\s*portalInvite = await invitePayerToPortal/, 'the call is not wrapped');
  assert.match(window, /catch \(err: any\) \{/);
  assert.match(window, /invite threw/, 'a thrown invite should be reported, not swallowed silently');
});

test('the automatic path never forces, and the office always can', () => {
  /*
   * The whole reason this is one function with a flag. The settlement must
   * never re-send — a second "welcome to your portal" reads as phishing —
   * and the office must be able to, or a bounced invite is unrecoverable.
   */
  assert.match(payerPath, /force: false/, 'the settlement could re-invite somebody');
  assert.match(staffRoute, /force: true/, 'the office cannot re-send a bounced invite');
  assert.match(staffRoute, /isAdminRequest\(c\)/, 'anybody on staff could issue a login');
  assert.match(staffRoute, /no email address on file/i, 'a refusal has to say why, not fail quietly');
});

test('an account that already exists is left alone', () => {
  assert.match(helper, /already has an account/, 'an existing login would be re-invited');
  /* Answered from the user record rather than by sending anything. */
  assert.match(helper, /generateLink\(\{ type: 'recovery', email \}\)/);
  assert.ok(
    !/resetPasswordForEmail/.test(helper),
    'that would email the customer a password reset out of nowhere',
  );
});

test('once only, whatever settles the payment and however many draws follow', () => {
  assert.match(helper, /portal_invited:\$\{email\}/, 'there is no stamp, so a second draw re-invites');
  assert.match(helper, /already\?\.invitedAt/);
  assert.match(helper, /reason: 'already invited'/);
});

test('no email means no invite, and it says so rather than failing quietly', () => {
  assert.match(helper, /email\.includes\('@'\)/);
  assert.match(helper, /reason: 'no email on the record'/,
    'a silent skip here is how the two contactless quotes stayed invisible');
});

test('a paying homeowner is not handed a subscription', () => {
  assert.match(helper, /portalType: 'customer'/);
  assert.match(helper, /grantFullAccess: false/, 'that flag is the vendor ladder, not a customer window');
  assert.match(helper, /trialMonths: 0/);
});

test('SMS is off until the carrier approves, and the switch is visible', () => {
  assert.match(helper, /sendSms: false/);
  assert.match(helper, /sendEmail: true/);
});

test('the office gets the link, because the email is the half that fails', () => {
  assert.match(helper, /admin_alerts/, 'a bounced invite would be unrecoverable');
  assert.match(helper, /inviteLink/);
  assert.match(helper, /could NOT be emailed/, 'the failure case needs its own wording, not the success one');
  /* And the alert write cannot take the invite down with it. */
  const alertBlock = helper.slice(helper.indexOf('admin_alerts'));
  assert.match(alertBlock, /catch \(err\) \{/);
});

test('the plan it came from is recorded, so the next session finds the reasoning', () => {
  const plan = read('tasks/customer-portal-on-payment-plan.md');
  assert.match(plan, /Stripe Checkout/, 'the why-not-in-the-card-form half must be written down');
  assert.match(plan, /verified/i, 'the claim-on-verified-email rule is the one that must not bend');
  assert.match(plan, /already has an account/i);
});
