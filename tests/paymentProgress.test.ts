/**
 * What a job's money adds up to, on every screen that asks.
 *
 * Eric, 2026-11-30: "why dont i see the payment in the pipline once the
 * payment was accepted it should post in there".
 *
 * The figures here go on the pipeline card and in every portal, so the thing
 * worth testing is not the arithmetic — it is which SOURCE each figure comes
 * from. `paid` comes from payment records, because a schedule marked paid is
 * a claim and a payment record is the evidence. `next` comes from the
 * schedule, because that is what the customer agreed to. And where the two
 * disagree it is reported, because that disagreement is a real event: it
 * happened on 2026-11-30 when a paid deposit was ignored by the webhook and
 * the schedule went on saying the money was owed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paymentProgress, paymentHasLanded } from '../supabase/functions/server/paymentProgress.ts';

const quote = (draws: any[], over: Record<string, unknown> = {}) => ({
  id: 'qt-1', totalCost: 10, paymentSchedule: draws, ...over,
});
const twoStage = (over: any[] = []) => [
  { id: 'd1', label: 'Deposit', amount: 5, status: 'pending', trigger: 'On accepting this quote', ...(over[0] || {}) },
  { id: 'd2', label: 'Final payment', amount: 5, status: 'pending', trigger: 'On completion', ...(over[1] || {}) },
];
const paid = (over: Record<string, unknown> = {}) => ({
  quoteId: 'qt-1', status: 'paid', amount: 5, cardFee: 0.45, chargedTotal: 5.45,
  drawLabel: 'Deposit', paidAt: '2026-11-30T01:18:17.938Z', ...over,
});

test('nothing paid reads as nothing paid, and names what is next', () => {
  const p = paymentProgress(quote(twoStage()), []);
  assert.equal(p.contractTotal, 10);
  assert.equal(p.paidTotal, 0);
  assert.equal(p.remaining, 10);
  assert.equal(p.percentPaid, 0);
  assert.equal(p.next?.id, 'd1');
  assert.equal(p.next?.label, 'Deposit');
  assert.equal(p.lastPaid, null);
});

test("DENISE'S JOB, as the record actually stands", () => {
  const p = paymentProgress(
    quote(twoStage([{ status: 'paid', paidAt: '2026-11-30T01:18:17.938Z', paymentId: 'pay_1' }])),
    [paid({ id: 'pay_1' })],
  );
  assert.equal(p.paidTotal, 5);
  assert.equal(p.remaining, 5);
  assert.equal(p.percentPaid, 50);
  assert.equal(p.drawsPaid, 1);
  assert.equal(p.next?.id, 'd2', 'the final payment is what is next');
  assert.equal(p.lastPaid?.amount, 5);
  assert.equal(p.lastPaid?.label, 'Deposit');
  assert.equal(p.discrepancy, null);
});

test('PAID COMES FROM PAYMENTS, NOT FROM THE SCHEDULE SAYING SO', () => {
  // A schedule marked paid with no payment behind it is what the webhook bug
  // produced in reverse, and it must not report a job as half settled.
  const p = paymentProgress(quote(twoStage([{ status: 'paid' }])), []);
  assert.equal(p.paidTotal, 0, 'no payment record, no money');
  assert.ok(p.discrepancy, 'and the disagreement is reported');
  assert.match(String(p.discrepancy), /schedule shows \$5\.00 paid but only \$0\.00 is recorded/);
});

test('AND THE REVERSE — money in with the schedule still saying it is owed', () => {
  // This is exactly 2026-11-30: Stripe took $5.15, the webhook answered 200,
  // and the schedule went on saying the deposit was due.
  const p = paymentProgress(quote(twoStage()), [paid()]);
  assert.equal(p.paidTotal, 5);
  assert.match(String(p.discrepancy), /\$5\.00 has been received but the schedule only shows \$0\.00/);
});

test('A CHECKOUT NOBODY FINISHED IS NOT MONEY', () => {
  // It sat in exactly this state while the money was really in Stripe. Worth
  // surfacing as a count; never worth counting as paid.
  const p = paymentProgress(quote(twoStage()), [paid({ status: 'pending_confirmation' })]);
  assert.equal(p.paidTotal, 0);
  assert.equal(p.pendingCount, 1);
  assert.equal(p.remaining, 10);
});

test('THE CARD FEE AND THE TIP ARE NOT PART OF THE CONTRACT', () => {
  // A bar built on chargedTotal shows a job overpaid the moment somebody tips.
  const p = paymentProgress(quote(twoStage()), [paid({ amount: 5, cardFee: 0.45, tip: 40, chargedTotal: 45.45 })]);
  assert.equal(p.paidTotal, 5);
  assert.equal(p.remaining, 5);
  assert.equal(p.percentPaid, 50);
});

test('another job\'s payments never count towards this one', () => {
  const p = paymentProgress(quote(twoStage()), [paid({ quoteId: 'qt-OTHER' }), paid()]);
  assert.equal(p.paidTotal, 5);
});

test('the contract total prefers what the draws add up to', () => {
  // A stored total that disagrees with the schedule is the bug this project
  // has chased more than once; the draws are what the customer agreed to pay.
  const p = paymentProgress(quote(twoStage(), { totalCost: 99 }), []);
  assert.equal(p.contractTotal, 10);
  // With no schedule at all, the stored figure is all there is.
  assert.equal(paymentProgress(quote([], { totalCost: 99 }), []).contractTotal, 99);
});

test('fully paid reads as settled, with nothing next', () => {
  const p = paymentProgress(
    quote(twoStage([{ status: 'paid' }, { status: 'paid' }])),
    [paid({ id: 'p1' }), paid({ id: 'p2', drawLabel: 'Final payment' })],
  );
  assert.equal(p.paidTotal, 10);
  assert.equal(p.remaining, 0);
  assert.equal(p.percentPaid, 100);
  assert.equal(p.next, null);
  assert.equal(p.discrepancy, null);
});

test('overpayment does not produce a negative balance or a bar past 100', () => {
  const p = paymentProgress(quote(twoStage()), [paid({ amount: 25 })]);
  assert.equal(p.remaining, 0);
  assert.equal(p.percentPaid, 100);
});

test('a junk or empty quote does not throw', () => {
  for (const q of [null, undefined, {}, { paymentSchedule: 'soon' }, { id: 'x' }]) {
    assert.doesNotThrow(() => paymentProgress(q as any, []));
  }
  const p = paymentProgress(null as any, [paid()]);
  assert.equal(p.contractTotal, 0);
  assert.equal(p.percentPaid, 0, 'no contract figure means no bar, not a division by zero');
});

test('a draw with no amount is not offered as the next payment', () => {
  // The route would refuse it, so putting it on screen as "next" is a button
  // that cannot work.
  const p = paymentProgress(quote([
    { id: 'd1', label: 'Allowance TBC', amount: 0, status: 'pending' },
    { id: 'd2', label: 'Final payment', amount: 5, status: 'pending' },
  ]), []);
  assert.equal(p.next?.id, 'd2');
});

test('what counts as arrived', () => {
  for (const s of ['paid', 'completed', 'succeeded', 'PAID']) {
    assert.equal(paymentHasLanded({ status: s }), true, s);
  }
  for (const s of ['pending_confirmation', 'processing', 'failed', 'refunded', '', undefined]) {
    assert.equal(paymentHasLanded({ status: s }), false, String(s));
  }
});

/* ── the customer's own view of it ──────────────────────────────────────── */

import { readFileSync } from 'node:fs';
/* Normalised — see the note in cardFeeAgrees.test.ts. */
const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
  .split('\r\n').join('\n');

function routeBody(marker: string): string {
  const from = server.slice(server.indexOf(marker));
  const end = from.indexOf('\napp.get(', 40);
  const body = end > 0 ? from.slice(0, end) : from;
  if (body.length < 200) throw new Error(`route not found: ${marker}`);
  return body;
}

test('A CUSTOMER SEES THEIR OWN RECORDS AND NOBODY ELSE\'S', () => {
  /*
   * The portal's payments tab was invoice-only, and a quote deposit raises no
   * invoice — so Denise paid $5.15 and the one screen meant to answer "what
   * have I paid" could not mention it.
   *
   * Scoped by `ownsFinancialRecord` on the server, the predicate the rest of
   * the financial routes use, and never by anything the request claims about
   * who is asking: a customer-facing money route that trusted a body field
   * would be every customer's schedule available to any signed-in account.
   */
  const block = routeBody("me/payments'");
  assert.match(block, /ownsFinancialRecord\(q, email\)/, 'their quotes');
  assert.match(block, /ownsFinancialRecord\(p, email\)/, 'their payments');
  assert.match(block, /String\(user\.email\)\.toLowerCase\(\)/, 'the email comes from the verified session');
  assert.ok(!/body\.(email|customerEmail)/.test(block), 'never from the request');
});

test('and NOT the staff view: the bookkeeping discrepancy is stripped', () => {
  // "We have recorded less than our own schedule claims" is a question for
  // the office. Telling a customer invites a conversation nobody can finish.
  const block = routeBody("me/payments'");
  assert.match(block, /const \{ discrepancy: _internal, \.\.\.customerSafe \} = progress;/);
  assert.match(block, /\.\.\.customerSafe,/);
});

test('only money that landed appears as a payment they made', () => {
  // An abandoned checkout is not a receipt. One of those sat at
  // `pending_confirmation` while the money really was in Stripe.
  const block = routeBody("me/payments'");
  assert.match(block, /\.filter\(\(p: any\) => paymentHasLanded\(p\)\)/);
});

test('the fee and the tip are reported beside the amount, not inside it', () => {
  // So the receipt list agrees with their card statement instead of quietly
  // differing from it by the surcharge.
  const block = routeBody("me/payments'");
  assert.match(block, /cardFee: Number\(p\.cardFee\) \|\| 0/);
  assert.match(block, /chargedTotal: Number\(p\.chargedTotal\) \|\| Number\(p\.amount\) \|\| 0/);
  assert.match(block, /amount: Number\(p\.amount\) \|\| 0/);
});

test('the portal offers only the NEXT draw, never a later one', () => {
  // Paying out of order is something the route refuses, so a button for a
  // later draw is a button that cannot work — worse than no button.
  const portal = readFileSync('src/app/components/portals/CustomerPortalView.tsx', 'utf8');
  assert.match(portal, /draw\.id === project\.next\?\.id \? \(/);
  assert.match(portal, /drawId: draw\.id,/);
  // And it goes through the consent dialog like every other card payment.
  assert.match(portal, /void startPayment\(\{\s*quoteId: project\.quoteId,/);
});

/* ── which portals get it, and which must not ───────────────────────────── */

test('THE PANEL IS IN THE PORTALS WHOSE ACCOUNTS PAY US', () => {
  // Eric, 2026-11-30: "update all poratls to track payments and upcomming
  // payments as well". A customer, a landlord, a property manager, a condo
  // manager and a condo association all HIRE US — they have quotes, draws and
  // deposits, and this panel is their answer.
  for (const f of [
    'src/app/components/portals/PropertyManagerPortalView.tsx',
    'src/app/components/portals/LandlordPortalView.tsx',
    'src/app/components/portals/CondoManagerPortalView.tsx',
    'src/app/components/portals/CondoAssociationPortalView.tsx',
  ]) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /<MyPaymentsPanel/, `${f} should show payments`);
    assert.match(src, /import MyPaymentsPanel from '\.\.\/payments\/MyPaymentsPanel'/, `${f} import`);
  }
});

test('AND NOT IN THE PORTALS WE OWE MONEY TO', () => {
  /*
   * A vendor, a subcontractor and an employee are the other direction: we owe
   * THEM, out of purchase orders, bids and hours. This panel asks "what have
   * you paid us", so dropping it there renders an empty box on the screen of
   * somebody waiting to be paid — worse than nothing, because it reads as an
   * answer. Their side is a different data source and is not built yet; it is
   * recorded as outstanding rather than faked with this.
   */
  for (const f of [
    'src/app/components/portals/VendorPortalView.tsx',
    'src/app/components/portals/EmployeePortalView.tsx',
    'src/app/components/portals/InvestorPortalView.tsx',
    'src/app/components/portals/AdvertiserPortalView.tsx',
  ]) {
    const src = readFileSync(f, 'utf8');
    assert.ok(!/MyPaymentsPanel/.test(src), `${f} must not claim to show what they paid us`);
  }
});

test('the shared panel takes the account from the session, not from a prop', () => {
  // The `email` prop only labels the checkout record. Who the figures belong
  // to is decided on the server, so a portal passing the wrong email — or
  // none — cannot show somebody else's money.
  const panel = readFileSync('src/app/components/payments/MyPaymentsPanel.tsx', 'utf8');
  assert.match(panel, /make-server-3eae23a6\/me\/payments/);
  assert.match(panel, /Authorization: `Bearer \$\{session\.access_token\}`/);
  assert.ok(!/email=\$\{/.test(panel), 'the email is never a query parameter');
  // Nothing on screen when the fetch fails: "you have paid nothing" and "we
  // could not find out" are different sentences.
  assert.match(panel, /if \(!projects\.length && !receipts\.length\) return null;/);
});

/* ── both copies of the quote, and the ask ──────────────────────────────── */

test('A SETTLED PAYMENT UPDATES BOTH COPIES OF THE QUOTE', () => {
  /*
   * Eric, 2026-11-30: "i just opened the quote editor and the last payment is
   * not shown in the payment schedule as paid".
   *
   * Because there are two copies of every quote and the payment routes wrote
   * one. The editor and the PDF read `pipeline_<wr>.quote`; the payment
   * routes read and wrote `quote:<id>`. So a paid deposit was recorded,
   * receipted, marked on the schedule and shown on the pipeline card — and
   * the editor, which is the desk Eric works from, still said the money was
   * owed. Every quote, not just the demo.
   */
  const settle = server.slice(server.indexOf('async function settleQuotePayment('));
  const body = settle.slice(0, settle.indexOf('\n  return out;\n}'));
  /* The canonical copy, through the one writer as of 2026-12-13 — and with
     `mirror: false`, because the targeted mirror below is this function's own
     and is the whole point of the assertions that follow. */
  assert.match(body, /writeQuote\(quote\.id,/, 'the canonical copy');
  assert.match(body, /mirror: false/, 'the store would overwrite the pipeline copy wholesale');
  assert.match(body, /kv\.getByPrefix\('pipeline_'\)/, 'and the pipeline copy');
  assert.match(body, /String\(row\?\.quote\?\.id \|\| ''\) !== String\(quote\.id\)/, 'matched by quote id');

  // Only the fields this function decided — the two copies differ elsewhere
  // on purpose, and overwriting wholesale would discard the editor's work.
  const pipeBlock = body.slice(body.indexOf("kv.getByPrefix('pipeline_')"));
  assert.match(pipeBlock, /paymentSchedule: paidSchedule/);
  assert.ok(!/quote: \{ \.\.\.quote \}/.test(pipeBlock), 'never the whole quote');

  // And its failure cannot fail the settlement — the money is on quote:<id>.
  assert.match(pipeBlock, /catch \(err: any\)/);
});

test('THERE IS NOW A STEP TO ASK FOR THE NEXT PAYMENT', () => {
  /*
   * "how can i request the final payment there must be step to trigger the
   * next payments". The quote link was issued once and carried the deposit;
   * every later draw sat on the schedule with nothing able to ask for it.
   */
  const route = server.slice(server.indexOf("quotes/:id/request-payment'"));
  const block = route.slice(0, route.indexOf('\napp.post('));

  assert.match(block, /if \(!user\?\.email \|\| !admin\)/, 'staff only');
  // Priced and validated by the same module the customer's checkout uses, so
  // the figure asked for is the figure that will be charged.
  assert.match(block, /quoteDrawPrice\(quote, wanted \|\| null\)/);
  assert.match(block, /draw\.error \|\| draw\.amount <= 0/, 'an already-paid draw is refused');
  /* THREE channels now, each reported separately — the portal notice was added
     on 2026-12-15: Eric, *"when i request a payment can you please add a
     notification in the customer portal as well with a link to pay?"*. The
     reply still names each one so a send that failed is visible rather than
     folded into a single "sent". */
  assert.match(block, /buildPaymentRequestEmail\(/);
  assert.match(block, /buildPaymentRequestSms\(/);
  assert.match(block, /paymentRequestNotice\(/);
  assert.match(block, /emailed, texted, notified, requestedAt: nowIso/);
  /* And all three carry the SAME link: one token to mint, one to revoke. */
  assert.equal((block.match(/mintShareToken\(\)/g) || []).length, 1, 'a second token was minted');
  // The ask is recorded on the draw, in BOTH copies — an ask only one copy
  // knows about is how somebody asks the same customer twice.
  assert.match(block, /requestedAt: nowIso, requestedBy: String\(user\.email \|\| ''\)/);
  assert.match(block, /kv\.getByPrefix\('pipeline_'\)/);
});

test('the request names the draw rather than re-sending the quote', () => {
  // A customer who has already agreed and already paid something is being
  // asked for a specific named amount. Sending the quote email again to ask
  // for a final payment reads as a company that has lost track of its job.
  const mod = readFileSync('supabase/functions/server/quoteLinkEmail.ts', 'utf8')
    .split('\r\n').join('\n');
  const fn = mod.slice(mod.indexOf('export function buildPaymentRequestEmail('));
  const body = fn.slice(0, fn.indexOf('\n/** The same request, as a text.'));
  assert.match(body, /Payment request/, 'it says what it is');
  assert.match(body, /settles the contract in full/, 'and can say so truthfully');
  assert.match(body, /remainingAfter/, 'because it knows what is left');
  // The surcharge is disclosed where they decide, with the free alternative.
  assert.match(body, /Card processing fee/);
  assert.match(body, /Cash or check carries no fee/);
});
