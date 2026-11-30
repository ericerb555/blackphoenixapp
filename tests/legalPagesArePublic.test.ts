/**
 * A privacy policy nobody can read is not a privacy policy.
 *
 * Eric, 2026-11-30, filling in the Facebook app: "i need privacy policy url and
 * terms of service and data deletion instruction url".
 *
 * `PrivacyPolicy` and `TermsOfService` had been written and routed for months.
 * NEITHER WAS PUBLIC. `App.tsx` computes one `isPublicPath` from `publicRoutes`
 * and both the redirect and the render gate read it, so the URL handed to a
 * Facebook reviewer, an app store, Stripe or a customer bounced to /login.
 *
 * It went unnoticed for the same reason the prefix-route bug did: signed-in
 * staff short-circuit that branch entirely, so the only people who could open
 * these pages were the ones who had no need to.
 *
 * WHY THIS READS THE SOURCE
 *
 * The guard lives in `App.tsx`, which pulls in the Supabase client and the
 * whole route map, so the test runner cannot load it. `publicRoutes` is a flat
 * array of page names and `routes.tsx` is a flat map, so both can be read
 * honestly — and what has to be asserted is membership of one and the other,
 * which is exactly what they hold.
 *
 * The pairing is the point: a name in `publicRoutes` with no route renders
 * nothing, and a route not in `publicRoutes` redirects. Either alone passes a
 * careless check and still fails a reviewer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8').split('\r\n').join('\n');

const app = read('src/app/App.tsx');
const routes = read('src/app/routes.tsx');

/** The names `App.tsx` lets through without an account. */
const publicRoutes: string[] = (() => {
  const from = app.slice(app.indexOf('const publicRoutes = ['));
  const body = from.slice(0, from.indexOf('\n  ];'));
  assert.ok(body.length > 200, 'publicRoutes not found');
  return (body.match(/'([a-z0-9-]*)'/g) || []).map((q) => q.slice(1, -1));
})();

/** Every page name `routes.tsx` can render. */
const routed = (routes.match(/^\s*"([a-z0-9-]+)":/gm) || [])
  .map((m) => m.replace(/[^a-z0-9-]/g, ''));

/* The three Meta asks for, plus the ones other reviewers ask for. */
const MUST_BE_PUBLIC = [
  'privacy', 'privacy-policy',
  'terms', 'terms-of-service',
  'data-deletion', 'data-deletion-instructions', 'delete-my-data',
  'refund-policy', 'refunds', 'return-policy',
  'security',
];

test('EVERY LEGAL PAGE OPENS WITHOUT AN ACCOUNT', () => {
  for (const name of MUST_BE_PUBLIC) {
    assert.ok(
      publicRoutes.includes(name),
      `/${name} is not in publicRoutes — a signed-out reviewer gets /login`,
    );
  }
});

test('and every one of them actually renders something', () => {
  // A public name with no route is a blank page, which fails a review just as
  // surely as a redirect — and looks like the site is broken.
  for (const name of MUST_BE_PUBLIC) {
    assert.ok(routed.includes(name), `/${name} is public but has no route in routes.tsx`);
  }
});

test('THE DATA DELETION PAGE SAYS HOW TO ASK AND WHAT IS KEPT', () => {
  /*
   * Meta accepts instructions in place of a callback, but they have to BE
   * instructions. And the retained-records section is what makes the rest
   * credible: a contractor cannot delete a signed contract or a tax record on
   * request, and a page implying otherwise promises something the business
   * would then break.
   */
  const page = read('src/app/pages/DataDeletion.tsx');
  assert.match(page, /mailto:/, 'there must be a way to actually ask');
  /* Whitespace-flexible: the phrase wraps across lines in the JSX, and a test
     that depends on where the formatter broke a line is testing the formatter. */
  assert.match(page, /Data\s+deletion\s+request/i, 'it names the subject line to use');
  assert.match(page, /business days/, 'it says how long confirming takes');
  assert.match(page, /30 days/, 'and how long the deletion takes');
  assert.match(page, /have to keep/i, 'and what cannot be deleted');
  assert.match(page, /Signed contracts/i);
  assert.match(page, /Invoices, payments/i);
});

test('THE DELETION PAGE GIVES A MAILBOX THAT RECEIVES MAIL', () => {
  /*
   * This asserted that the deletion page matched the privacy policy, on the
   * reasoning that two addresses are one going unread. Eric corrected it:
   * "use blackphoenixbuilds@proton.me for the deletion email."
   *
   * He is right and the original test was wrong about which property matters.
   * The privacy policy says privacy@blackphoenixbuilds.com and the terms say
   * legal@blackphoenixbuilds.com — a domain this app does not send from, and
   * whether either mailbox exists is unverified. Consistency with an address
   * that bounces is worth nothing: Meta emails this one during review, and a
   * person exercising a data right would get silence.
   *
   * So what is pinned is that this page carries the address known to work. The
   * other two are on tasks/found-not-fixed.md, because what a privacy policy
   * says it is reachable at is Eric's decision rather than a tidy-up.
   */
  const deletion = read('src/app/pages/DataDeletion.tsx');
  const addressOf = (src: string) => (src.match(/'([^'\s]+@[^'\s]+)'/) || [])[1];
  assert.equal(addressOf(deletion), 'blackphoenixbuilds@proton.me');
  // And it is reachable in one tap, not just printed.
  assert.match(deletion, /mailto:\$\{CONTACT_EMAIL\}/);
});

test('it mentions removing the app from Facebook, which is not the same as deletion', () => {
  // The distinction a Meta reviewer looks for: revoking the connection stops
  // further sharing; it does not delete what is already held.
  const page = read('src/app/pages/DataDeletion.tsx');
  assert.match(page, /Facebook or Instagram/);
  assert.match(page, /does not by itself delete/i);
});
