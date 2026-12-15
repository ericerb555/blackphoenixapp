/**
 * A PAYMENT REQUEST REACHES THE CUSTOMER'S OWN PORTAL.
 *
 * Eric, 2026-12-15: *"when i request a payment can you please add a
 * notification in the customer portal as well with a link to pay?"*
 *
 * The portal already drew notices and nothing ever filled them — every
 * customer saw one hardcoded "Welcome!" row for ever, and dismissing it was
 * local state that came back on the next load.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  paymentRequestNotice, noticeKey, noticePrefixFor, visibleNotices, noticeBelongsTo,
} from '../supabase/functions/server/portalNotices.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = strip(read('supabase/functions/server/index.tsx'));
const routes = strip(read('supabase/functions/server/portal-notices.tsx'));
const portal = strip(read('src/app/components/portals/CustomerPortalView.tsx'));

const NOTICE = {
  owner: 'Sarah@Example.TEST',
  quoteId: 'qt-1792273967124',
  quoteNumber: 'Q-2026-0008',
  drawLabel: 'Deposit',
  amount: 5288.26,
  link: 'https://theblackphoenixcompany.com/customer-quote-approval?token=abc',
  now: '2026-12-15T10:00:00.000Z',
};

/* ── what the customer is told ────────────────────────────────────────────── */

test('THE AMOUNT IS IN THE TITLE', () => {
  /* "A payment is due" with no figure makes somebody open a link to find out
     what they owe, which is the opposite of telling them. */
  const n = paymentRequestNotice(NOTICE)!;
  assert.match(n.title, /Deposit due/);
  assert.match(n.title, /\$5,288\.26/);
  assert.equal(n.amount, 5288.26);
  assert.match(n.message, /Q-2026-0008/);
  assert.equal(n.linkLabel, 'Pay now');
});

test('it carries the link it was given, not one of its own', () => {
  /* The same token the email carries. A second one would be a second thing to
     revoke, and one of them would be forgotten. */
  assert.equal(paymentRequestNotice(NOTICE)!.link, NOTICE.link);
});

test('the owner is lowercased, because that is how it is looked up', () => {
  const n = paymentRequestNotice(NOTICE)!;
  assert.equal(n.owner, 'sarah@example.test');
  assert.equal(noticeKey(n.owner, n.id), `customer_notice:sarah@example.test:${n.id}`);
  assert.equal(noticePrefixFor('Sarah@Example.TEST'), 'customer_notice:sarah@example.test:');
});

test('ASKING TWICE UPDATES THE NOTICE RATHER THAN STACKING A SECOND', () => {
  /* One per draw, not per press — otherwise a customer who was chased twice
     has two identical demands sitting on their dashboard. */
  const a = paymentRequestNotice(NOTICE)!;
  const b = paymentRequestNotice({ ...NOTICE, now: '2026-12-16T10:00:00.000Z', amount: 5288.26 })!;
  assert.equal(a.id, b.id);
  /* And a DIFFERENT draw is a different notice. */
  const final = paymentRequestNotice({ ...NOTICE, drawLabel: 'On completion' })!;
  assert.notEqual(final.id, a.id);
});

test('no email means no portal to notify, and it says so rather than throwing', () => {
  assert.equal(paymentRequestNotice({ ...NOTICE, owner: '' }), null);
  assert.equal(paymentRequestNotice({ ...NOTICE, owner: 'not-an-address' }), null);
  assert.equal(paymentRequestNotice({ ...NOTICE, link: '' }), null);
});

/* ── whose notices they are ───────────────────────────────────────────────── */

test('NEITHER ROUTE TAKES AN ADDRESS', () => {
  /*
   * The whole of the scoping. A route that accepts whose notices to fetch is a
   * route that hands one customer another's, and this store holds what people
   * owe.
   */
  assert.match(routes, /const user = await intakeActor\(c\);/);
  assert.match(routes, /String\(user\?\.email \|\| ''\)\.trim\(\)\.toLowerCase\(\)/);
  assert.doesNotMatch(routes, /c\.req\.query\('email'\)/);
  assert.doesNotMatch(routes, /body\?\.email/);
  /* The id is the only parameter, and it is only used under the owner's own
     key prefix. */
  assert.match(routes, /noticeKey\(owner, id\)/);
});

test('a notice is checked against its owner as well as its key', () => {
  assert.equal(noticeBelongsTo({ owner: 'sarah@example.test' }, 'Sarah@Example.TEST'), true);
  assert.equal(noticeBelongsTo({ owner: 'someone@else.test' }, 'sarah@example.test'), false);
  assert.equal(noticeBelongsTo({}, 'sarah@example.test'), false);
  assert.equal(noticeBelongsTo({ owner: 'sarah@example.test' }, ''), false);
});

test('not found and not yours answer the same way', () => {
  /* A different message would let somebody probe for other people's notice
     ids. */
  const dismiss = routes.slice(routes.indexOf('portalNoticesRouter.post'));
  assert.match(dismiss, /if \(!notice \|\| !noticeBelongsTo\(notice, owner\)\) \{\n      return c\.json\(\{ success: false, error: 'No such notice\.' \}, 404\);/);
});

/* ── what the portal draws ────────────────────────────────────────────────── */

test('dismissed notices are not drawn, newest first', () => {
  const rows = [
    { id: 'a', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'b', createdAt: '2026-12-15T00:00:00Z' },
    { id: 'c', createdAt: '2026-12-10T00:00:00Z', dismissedAt: '2026-12-11T00:00:00Z' },
  ];
  assert.deepEqual(visibleNotices(rows).map((n) => n.id), ['b', 'a']);
  assert.equal(visibleNotices(Array.from({ length: 40 }, (_, i) => ({ id: String(i), createdAt: '2026-12-01T00:00:00Z' }))).length, 12);
});

test('THE PAY LINK IS A BUTTON, AND DISMISSAL STICKS', () => {
  assert.match(portal, /notice\.link && \(/);
  assert.match(portal, /\{notice\.linkLabel \|\| 'Open'\}/);
  /* Dismissal reaches the server now — it was local state, so a payment
     request came back on the next load. */
  assert.match(portal, /\/portal\/notices\/\$\{encodeURIComponent\(noticeId\)\}\/dismiss/);
  assert.match(portal, /method: 'POST'/);
  /* And the welcome row is only a fallback. */
  assert.match(portal, /setActiveNotices\(notices\.length \? notices : DEFAULT_NOTICES\)/);
});

/* ── the request writes it, and a failure does not cost the request ───────── */

test('A FAILED NOTICE DOES NOT FAIL THE PAYMENT REQUEST', () => {
  /*
   * The ask has already gone out by email and SMS by the time this runs.
   * Reporting failure would be a lie about the part that matters, so it is a
   * third channel reported beside the other two.
   */
  const at = server.indexOf("quotes/:id/request-payment'");
  assert.notEqual(at, -1);
  const route = server.slice(at, server.indexOf('\napp.', at + 10));
  assert.match(route, /let notified: \{ sent: boolean; to\?: string; error\?: string \} = \{ sent: false \};/);
  assert.match(route, /catch \(err: any\) \{\n      notified = \{ sent: false/);
  assert.match(route, /emailed, texted, notified, requestedAt: nowIso,/);
  /* The same link the email was built with — not a second token. */
  assert.match(route, /paymentRequestNotice\(\{[\s\S]{0,320}link,/);
  assert.equal((route.match(/mintShareToken\(\)/g) || []).length, 1, 'a second token was minted for the portal');
});
