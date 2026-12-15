/**
 * Pricing any draw on a quote, and marking it when it is paid.
 *
 * Eric, 2026-11-29: "yes do the link for the final payment too then i can
 * test it please make sure it the corret business black phoenix builds".
 *
 * The deposit was the only thing payable from a link. Every other draw had to
 * become an invoice, and an invoice is only visible to a signed-in account —
 * so the customer who paid a deposit from their phone was then chased for the
 * balance by another route entirely.
 *
 * What is asserted here is the part that decides money: that a draw is priced
 * from the stored schedule and never from a request, that an already-paid draw
 * is REFUSED rather than quietly replaced by a different one of the same size,
 * and that marking a draw paid reports honestly when it changed nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  quoteDrawPrice, withDrawPaid, paymentAlreadyTaken,
} from '../supabase/functions/server/quoteDrawPrice.ts';

const quote = (draws: any[]) => ({ id: 'qt-1', paymentSchedule: draws });

const twoStage = () => quote([
  { id: 'd1', label: 'Deposit', amount: 5, status: 'pending' },
  { id: 'd2', label: 'Final payment', amount: 5, status: 'pending' },
]);

/* ── pricing ────────────────────────────────────────────────────────────── */

test('a named draw is priced from the schedule', () => {
  const d = quoteDrawPrice(twoStage(), 'd2');
  assert.equal(d.drawId, 'd2');
  assert.equal(d.label, 'Final payment');
  assert.equal(d.amount, 5);
  assert.equal(d.index, 2);
  assert.equal(d.of, 2);
  assert.equal(d.error, undefined);
});

test('with no id it is the next one owed, not the first on the list', () => {
  const q = twoStage();
  q.paymentSchedule[0].status = 'paid';
  const d = quoteDrawPrice(q, null);
  assert.equal(d.drawId, 'd2');
  assert.equal(d.index, 2, 'the position shown is its real place in the schedule');
});

test('AN ALREADY-PAID DRAW IS REFUSED, never swapped for the next one', () => {
  // The two draws here are the same size. A customer returning to an old link
  // and pressing the button again must be told it is settled — silently
  // charging them for a different draw of identical value is the worst
  // available outcome, because the receipt would look right.
  const q = twoStage();
  q.paymentSchedule[0].status = 'paid';
  const d = quoteDrawPrice(q, 'd1');
  assert.equal(d.amount, 0);
  assert.match(String(d.error), /already been made/);
  assert.equal(d.drawId, 'd1', 'it names the draw they asked for, not another');
});

test('an id that is not on this quote is refused', () => {
  // The id is the one thing taken from the request, so it is the one thing
  // that has to be checked against the record.
  const d = quoteDrawPrice(twoStage(), 'd9');
  assert.equal(d.amount, 0);
  assert.match(String(d.error), /not on this quote/);
});

test('a draw with no amount cannot be charged', () => {
  for (const amount of [0, null, undefined, -5, 'free', NaN]) {
    const d = quoteDrawPrice(quote([{ id: 'd1', label: 'Deposit', amount }]), 'd1');
    assert.equal(d.amount, 0, JSON.stringify(amount));
    assert.ok(d.error, JSON.stringify(amount));
  }
});

test('a fully paid schedule says so rather than offering something', () => {
  const q = quote([
    { id: 'd1', label: 'Deposit', amount: 5, status: 'paid' },
    { id: 'd2', label: 'Final payment', amount: 5, status: 'paid' },
  ]);
  const d = quoteDrawPrice(q, null);
  assert.equal(d.amount, 0);
  assert.match(String(d.error), /Every payment .* has been made/);
});

test('a quote with no schedule, and no quote at all', () => {
  assert.match(String(quoteDrawPrice(quote([]), null).error), /no payment schedule/);
  assert.match(String(quoteDrawPrice(null, null).error), /could not be found/);
  // A schedule that is not a list is treated as no schedule, not crashed on.
  assert.ok(quoteDrawPrice({ paymentSchedule: 'soon' } as any, null).error);
});

test('an unlabelled draw still gets something a customer can read', () => {
  const d = quoteDrawPrice(quote([{ id: 'd1', amount: 100 }]), 'd1');
  assert.equal(d.label, 'Payment');
  assert.equal(d.amount, 100);
});

test('the figure is rounded to the cent and never scaled', () => {
  assert.equal(quoteDrawPrice(quote([{ id: 'd1', amount: 3333.335 }]), 'd1').amount, 3333.34);
  assert.equal(quoteDrawPrice(quote([{ id: 'd1', amount: '250.50' }]), 'd1').amount, 250.5);
});

/* ── marking it paid ────────────────────────────────────────────────────── */

test('marking a draw paid records when, and by which payment', () => {
  const q = twoStage();
  const next = withDrawPaid(q, 'd2', '2026-11-29T12:00:00.000Z', 'pay_1');
  assert.ok(next);
  assert.equal(next![1].status, 'paid');
  assert.equal(next![1].paidAt, '2026-11-29T12:00:00.000Z');
  assert.equal(next![1].paymentId, 'pay_1');
  assert.equal(next![0].status, 'pending', 'the other draws are untouched');
});

test('IT DOES NOT MUTATE THE STORED SCHEDULE', () => {
  // The caller writes the returned list back under its own key. A function
  // that edited the object in place would have already changed the record
  // before the write it reports, so a failed write would leave the two
  // disagreeing.
  const q = twoStage();
  withDrawPaid(q, 'd1', 'now', 'pay_1');
  assert.equal(q.paymentSchedule[0].status, 'pending');
});

test('NOTHING CHANGED IS REPORTED AS NULL, not as a successful write', () => {
  // This is what lets the route tell "recorded" from "there was nothing to
  // record" — a retried Stripe confirmation must not write the same schedule
  // back and log a second success.
  const q = twoStage();
  q.paymentSchedule[0].status = 'paid';
  assert.equal(withDrawPaid(q, 'd1', 'now', 'pay_2'), null, 'already paid');
  assert.equal(withDrawPaid(q, 'd9', 'now', 'pay_2'), null, 'unknown id');
  assert.equal(withDrawPaid(q, '', 'now', 'pay_2'), null, 'no id');
  assert.equal(withDrawPaid({}, 'd1', 'now'), null, 'no schedule');
});

test('a paid draw keeps the payment that paid it', () => {
  // Re-confirming must not overwrite the first payment id with a later one;
  // that is the thread back from the money to the record.
  const q = twoStage();
  const once = withDrawPaid(q, 'd1', 't1', 'pay_1')!;
  assert.equal(withDrawPaid({ paymentSchedule: once }, 'd1', 't2', 'pay_2'), null);
  assert.equal(once[0].paymentId, 'pay_1');
});

/* ── where it is wired ──────────────────────────────────────────────────── */

/* Normalised — see the note in cardFeeAgrees.test.ts. `routeBody` below
   slices on a newline before `app.post(`, and would find nothing at all in a
   CRLF file. */
const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
  .split('\r\n').join('\n');

/**
 * One route, from its registration to the next one.
 *
 * These assertions used a fixed 6,000-character window, and the consent
 * gate added about ninety lines — which pushed the checkout URLs out of
 * view and left a security assertion passing against an empty match list.
 * An absence test that cannot see the code it is watching is worse than no
 * test, so the bounds are now the route itself.
 */
function routeBody(marker: string): string {
  const from = server.slice(server.indexOf(marker));
  const end = from.indexOf('\napp.post(', 40);
  const body = end > 0 ? from.slice(0, end) : from;
  if (body.length < 200) throw new Error(`route not found: ${marker}`);
  return body;
}

test('THE LINK ROUTE PRICES THE DRAW, and takes only its name from the body', () => {
  const block = routeBody("quotes/by-token/:token/pay'");
  assert.match(block, /quoteDrawPrice\(quote, wantedDraw\)/);
  assert.match(block, /quoteDepositPrice\(quote\)/, 'no drawId still means the deposit');
  assert.ok(!/body\.amount|body\?\.amount/.test(block), 'the body must never set the amount');
  assert.ok(!/body\.description|body\?\.description/.test(block), 'nor the description');
});

test('A QUOTE SETTLES INTO BLACK PHOENIX BUILDS, by construction', () => {
  // Eric: "please make sure it the corret business black phoenix builds".
  const block = routeBody("quotes/by-token/:token/pay'");
  assert.match(block, /const rail: StripeAccount = 'services'/);
  assert.ok(!/tbpco/i.test(block), 'the store rail is not reachable from a quote');
  assert.match(block, /stripeAccountBrand\(rail\)/, 'the line the customer reads names that account');
});

test('and the share token is kept out of the URLs Stripe stores', () => {
  // A credential good for thirty days does not belong in a third party's
  // dashboard; the return leg is identified by the payment and session ids.
  /* Sliced to the END OF THE ROUTE rather than a fixed window. The consent
     gate added ~90 lines ahead of the session, which pushed both URLs past a
     6,000-character cut-off — so the assertion started passing vacuously on
     an empty match list, which is the way a security test fails worst. */
  const from = server.slice(server.indexOf("quotes/by-token/:token/pay'"));
  const block = from.slice(0, from.indexOf('\napp.post('));
  const urls = block.match(/(success_url|cancel_url):[^\n]*/g) || [];
  assert.ok(urls.length >= 2, 'both URLs are set');
  for (const u of urls) assert.ok(!/token/i.test(u), u);
});

test('the schedule is marked and the quote stamped in ONE place', () => {
  // It was written into `payments/confirm` only — the one route a browser
  // cannot call, because it demands PAYMENT_CONFIRMATION_SECRET. So the
  // feature lived on the path no customer takes.
  assert.match(server, /async function settleQuotePayment\(/);
  assert.match(server, /withDrawPaid\(quote, String\(payment\.drawId\)/);
  const calls = server.match(/await settleQuotePayment\(payment\)/g) || [];
  assert.ok(calls.length >= 3, `all three payment routes settle the quote (found ${calls.length})`);
});

test('the return leg for a link customer does not ask for a sign-in', () => {
  /* Cut at the next route, or the window runs into `payments/complete`
     below — which does demand a session, correctly, and would have made this
     assertion pass for the wrong reason. */
  /* By its registration, not by the path string — the path also appears in
     PUBLIC_POST_PATHS above, whose note quotes "Sign in required." and so
     matched the very thing this test is checking is absent. */
  const from = server.slice(server.indexOf("app.post('/make-server-3eae23a6/payments/complete-quote'"));
  const route = from.slice(0, from.indexOf('app.post(', 40));
  assert.ok(!/financialActor|Sign in/.test(route), 'no session is demanded');
  // But it is still proved: the presented session id must be the one we opened.
  assert.match(route, /String\(payment\.stripeCheckoutSessionId \|\| ''\) !== sessionId/);
  assert.match(route, /retrieveStripeCheckoutSession/);
  assert.match(route, /verified\.payment_status !== 'paid'/);
  // And it must never be a way to settle anything else.
  assert.match(route, /!payment\.quoteId \|\| !payment\.depositBasis/);
});

test('AND IT IS REACHABLE — the auth wall lets that one path through', () => {
  // Probed on production before this was added: the route answered
  // "Sign in required." to a customer who had already paid. A 401 here
  // protects nothing, because the money has already moved; it only loses the
  // record. Public at the wall, proved at the door — the assertions above are
  // that door.
  const list = server.slice(server.indexOf('const PUBLIC_POST_PATHS'));
  const body = list.slice(0, list.indexOf('\n];'));
  assert.match(body, /^\s*'\/payments\/complete-quote',$/m);
  // The authenticated routes must NOT be on it.
  assert.ok(!/'\/payments\/complete',/.test(body), 'the signed-in route stays behind the wall');
  /*
   * `/payments/confirm` WAS asserted to stay behind the wall, and that was
   * wrong — reversed 2026-12-15 on production evidence.
   *
   * Eric: *"just got a payment from a customer and why cant the app tell it was
   * paid. i checked stripe and it did go through"*. It had. `stripe-webhooks`
   * forwards the event carrying a service-role key, which `intakeActor`
   * resolves to no user, so the wall called the tier `user` and answered:
   *
   *     [authgate] BLOCK POST /payments/confirm tier=user signedIn=false
   *
   * $20,000 taken by Stripe and left as `pending_confirmation`, retried and
   * refused every five minutes by the reconcile tick.
   *
   * This assertion was written while making `/payments/complete-quote` public,
   * as a guard against opening more than that change needed — a good instinct,
   * and its two siblings below still hold. But `/payments/confirm` is a MACHINE
   * endpoint with its own secret, the same shape as `/storage-backup/run` and
   * `/payments/cron-reconcile` already on that list, and the 401 protected
   * nothing: the money had already moved, so all the wall could do was lose the
   * record of it.
   *
   * `tests/stripeWebhookReachable.test.ts` now holds the positive form, derived
   * from the webhook's own source so a new forward cannot be missed again.
   */
  assert.ok(/'\/payments\/confirm',/.test(body), 'the webhook path must be past the wall');
  assert.ok(!/'\/payments\/create-checkout',/.test(body), 'and the general checkout');
});

test('the by-token pay route needs no wall entry — the prefix already covers it', () => {
  // `/quotes/by-token/` is a PUBLIC_PREFIX because reading and signing a quote
  // from a link were already public. Paying one belongs in the same family,
  // and putting it there means no new surface was opened at the wall.
  const prefixes = server.slice(server.indexOf('const PUBLIC_PREFIXES'));
  assert.match(prefixes.slice(0, prefixes.indexOf('\n];')), /'\/quotes\/by-token\/',/);
});

/* ── the webhook, which is the only path that does not need a browser ───── */

test('THE WEBHOOK SETTLES A PLATFORM PAYMENT, through the route that knows how', () => {
  /*
   * MEASURED 2026-11-30. Denise Erb paid a $5.15 deposit from a quote link.
   * Stripe took the money, delivered `checkout.session.completed` to our
   * endpoint, and the endpoint answered 200 — while nothing was recorded. The
   * payment sat at `pending_confirmation`, the schedule still said the
   * deposit was owed, and no receipt went out.
   *
   * Because the services branch is `handlePlanEvent`, which reads
   * `metadata.plan_id`, finds none, and reports "ignored" with a 200. So the
   * only thing that settled a quote payment was the customer's browser
   * returning — and a customer who closes the tab on Stripe's success screen
   * is one whose money we have taken and not recorded.
   */
  const hook = readFileSync('supabase/functions/stripe-webhooks/index.ts', 'utf8');

  // Claimed by OUR metadata, so it cannot swallow a store order or a renewal.
  assert.match(hook, /const platformPaymentId = String\(object\?\.metadata\?\.payment_id \|\| ''\)\.trim\(\);/);
  assert.match(hook, /!isStore/, 'the store keeps its own path');
  assert.match(hook, /checkout\.session\.async_payment_succeeded/, 'a bank debit settles later, and still settles');

  // Through `payments/confirm`, not a second copy of the settlement rules.
  assert.match(hook, /functions\/v1\/make-server-3eae23a6\/payments\/confirm/);
  assert.match(hook, /'X-Payment-Confirmation-Secret': secret/);

  // A failure must THROW so the outer handler 500s and Stripe retries.
  // Answering 200 on a failed settlement throws away the only other chance.
  const fn = hook.slice(hook.indexOf('async function settlePlatformPayment'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /throw new Error\(`payments\/confirm returned/);
  assert.ok(!/return \{ forwarded: false/.test(body), 'it must not swallow the failure');
});

test('and the checkout stamps the id the webhook claims it by', () => {
  // The link between the two. Without `metadata[payment_id]` on the session,
  // the webhook has nothing to match and the whole path is dead again.
  assert.match(server, /'metadata\[payment_id\]': paymentId/);
});

/* ── all four checkout events are accounted for ──────────────────────────── */

/**
 * Eric subscribed the endpoint to every `checkout.session.*` event on
 * 2026-11-30, after a real payment went unrecorded because no event had been
 * delivered for it at all.
 *
 * Two of the four settle a payment. The other two END one, and before this they
 * fell through to `handlePlanEvent`, found no `plan_id` and were answered 200 as
 * "ignored" — leaving the payment at `pending_confirmation` for ever, which is
 * indistinguishable from a webhook that has not arrived yet. Three such records
 * had been sitting in production since August.
 *
 * Source-text assertions, because this file is a Deno function the test runner
 * cannot import — same approach as the card-fee checks.
 */
test('EVERY checkout.session event the endpoint subscribes to is handled', () => {
  const hook = readFileSync('supabase/functions/stripe-webhooks/index.ts', 'utf8')
    .split('\r\n').join('\n');

  // Settled.
  assert.match(hook, /'checkout\.session\.completed',\s*'checkout\.session\.async_payment_succeeded'/);
  // Closed.
  assert.match(hook, /'checkout\.session\.expired':\s*"expired"/);
  assert.match(hook, /'checkout\.session\.async_payment_failed':\s*"failed"/);
});

test('A CLOSE MAY NEVER OVERWRITE MONEY THAT ARRIVED', () => {
  /*
   * Stripe can deliver `completed` and `expired` for one session and the order
   * is not guaranteed, so the closer has to refuse to downgrade a payment that
   * landed. This is the guard that makes the new branch safe.
   */
  const hook = readFileSync('supabase/functions/stripe-webhooks/index.ts', 'utf8')
    .split('\r\n').join('\n');
  const from = hook.slice(hook.indexOf('async function closePlatformPayment('));
  const body = from.slice(0, from.indexOf('\n}'));
  assert.ok(body.length > 200 && body.length < 4000, 'the function body was located');
  assert.match(body, /\["paid", "completed", "succeeded", "refunded", "demo"\]\.includes\(status\)/);
  /*
   * `demo` is in that list because it is a DELIBERATE classification, set by
   * the owner on a payment he has decided is a demonstration rather than a job
   * — four of them on 2026-11-30, two of which were real Stripe charges on his
   * own card, each carrying a `demoNote` saying so. A late `expired` event for
   * one of those sessions would otherwise overwrite that judgement with a
   * guess, and the note with nothing.
   */
  // And it must not touch the schedule: a draw is settled by payment and freed
  // by a recall, never by an abandoned checkout.
  assert.ok(!/paymentSchedule/.test(body), 'closing a checkout must not edit the schedule');
});

/* ── a paid draw cannot be billed again ──────────────────────────────────── */

test('POST /invoices REFUSES A DRAW THAT HAS BEEN PAID', () => {
  /*
   * Eric, 2026-11-30: "i should not be able to bill out something already
   * paid."
   *
   * The editor only offers the Raise-invoice button on a `pending` draw, so
   * this is the rest of the door: a stale page, a second tab, a retry after a
   * slow response, or anything calling the route directly. What it would
   * otherwise produce is a second invoice for money already in the bank, sent
   * to the customer who paid it.
   *
   * Source-text assertions, because `index.tsx` is a Deno function the test
   * runner cannot import.
   */
  const src = readFileSync('supabase/functions/server/index.tsx', 'utf8')
    .split('\r\n').join('\n');
  const from = src.slice(src.indexOf("app.post('/make-server-3eae23a6/invoices'"));
  const handler = from.slice(0, from.indexOf('\napp.'));
  assert.ok(handler.length > 500, 'the handler was located');

  // The draw is read from the stored quote, never from the request body.
  assert.match(handler, /kv\.get\(`quote:\$\{billedQuoteId\}`\)/);
  assert.match(handler, /drawById\(quoteForDraw\?\.paymentSchedule, billedDrawId\)/);
  // Paid is refused, with a 409 rather than a 400: the request is well formed
  // and the state is what says no.
  assert.match(handler, /drawStatus === 'paid'/);
  assert.match(handler, /alreadyPaid: true/);
  assert.match(handler, /\}, 409\);/);
});

test('but an already-INVOICED draw is still allowed to be re-raised', () => {
  // Re-raising after deleting a draft is ordinary, and `recall` is the
  // deliberate way back. Only money that has arrived is refused.
  const src = readFileSync('supabase/functions/server/index.tsx', 'utf8')
    .split('\r\n').join('\n');
  const from = src.slice(src.indexOf("app.post('/make-server-3eae23a6/invoices'"));
  const handler = from.slice(0, from.indexOf('\napp.'));
  assert.ok(!/drawStatus === 'invoiced'/.test(handler),
    'an invoiced draw must not be blocked — only a paid one');
});

/* ── asking again for money already received ──────────────────────────────── */

test('A PAYMENT AWAITING CONFIRMATION BLOCKS A SECOND REQUEST', () => {
  /*
   * Eric, 2026-12-15: *"i should not be able to request again when its been
   * recieved"*.
   *
   * The schedule's own `paid` flag was not enough. That day $20,000 sat on a
   * live Stripe session as `pending_confirmation` — the webhook was being
   * answered 401 — so the schedule still said unpaid and the request button
   * was still willing. The money had been received; only the record had not
   * caught up. That gap, between pressing pay and the webhook landing, is
   * exactly when somebody gets asked twice.
   */
  const taken = paymentAlreadyTaken(
    [{ id: 'p1', quoteId: 'qt-1', drawId: 'phase:Back Porch Rebuild', status: 'pending_confirmation', amount: 20000 }],
    'qt-1', 'phase:Back Porch Rebuild',
  );
  assert.ok(taken, 'a payment already with Stripe did not block a second request');
  assert.equal(taken!.status, 'pending_confirmation');
  assert.match(taken!.reason, /waiting to be confirmed/);
  assert.match(taken!.reason, /charge for it twice/);
});

test('a paid draw blocks it too, and says what was received', () => {
  const taken = paymentAlreadyTaken(
    [{ id: 'p2', quoteId: 'qt-1', drawId: 'deposit', status: 'paid', amount: 17000 }],
    'qt-1', 'deposit',
  );
  assert.match(taken!.reason, /already been made/);
  assert.match(taken!.reason, /\$17,000/);
});

test('A DECLINED CARD IS A REASON TO ASK AGAIN', () => {
  /* The guard must not strand a job because one attempt failed. */
  for (const status of ['failed', 'demo', 'cancelled', '']) {
    assert.equal(
      paymentAlreadyTaken([{ id: 'p3', quoteId: 'qt-1', drawId: 'deposit', status, amount: 100 }], 'qt-1', 'deposit'),
      null,
      `a ${status || 'blank'} payment blocked a new request`,
    );
  }
});

test('another quote or another draw is not this one', () => {
  const payments = [{ id: 'p4', quoteId: 'qt-1', drawId: 'deposit', status: 'paid', amount: 1 }];
  assert.equal(paymentAlreadyTaken(payments, 'qt-2', 'deposit'), null, 'a different quote blocked this one');
  assert.equal(paymentAlreadyTaken(payments, 'qt-1', 'final'), null, 'a different draw blocked this one');
  assert.equal(paymentAlreadyTaken(payments, '', 'deposit'), null);
  assert.equal(paymentAlreadyTaken(payments, 'qt-1', ''), null);
});

test('the route refuses BEFORE it mints a payable link', () => {
  /*
   * A link issued here is a link somebody can pay through. Refusing after
   * minting would leave a second payable link in existence for a draw that has
   * already been settled.
   */
  const route = routeBody("quotes/:id/request-payment'");
  const guard = route.indexOf('paymentAlreadyTaken(');
  const mint = route.indexOf('mintShareToken()');
  assert.notEqual(guard, -1, 'the guard is gone');
  assert.ok(guard < mint, 'a payable link is minted before the already-paid check');
  assert.match(route, /\}, 409\);/, 'a conflict, not a bad request');
});
