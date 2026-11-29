/**
 * The email that carries a quote link.
 *
 * Eric, 2026-11-29: "check if it emails and wire it if not". It did not. The
 * route minted a token, returned the URL, and the pipeline copied it to the
 * clipboard and announced "Quote sent!" — so a customer waiting for a quote
 * got nothing, and the follow-ups were scheduled anyway.
 *
 * The link in this email signs a contract, which is why what it says is built
 * in a pure module and asserted here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuoteLinkEmail } from '../supabase/functions/server/quoteLinkEmail.ts';

const base = {
  companyName: 'Black Phoenix Builds',
  customerName: 'Denise Erb',
  quoteNumber: 'Q-2026-0007',
  projectTitle: 'Back porch rebuild',
  total: 10,
  deposit: 10,
  link: 'https://example.test/customer-quote-approval?token=abc',
  expiresInDays: 30,
};

test('THE SUBJECT CARRIES THE COMPANY, THE NUMBER AND THE PRICE', () => {
  // It arrives among a dozen others and this line decides whether it is opened.
  const { subject } = buildQuoteLinkEmail(base);
  assert.match(subject, /Black Phoenix Builds/);
  assert.match(subject, /Q-2026-0007/);
  assert.match(subject, /\$10\.00/);
});

test('the link is in both the HTML and the text part', () => {
  // A quote that only renders as HTML is a blank message in some clients, and
  // the link has to survive that.
  const { html, text } = buildQuoteLinkEmail(base);
  assert.ok(html.includes(base.link), 'missing from the HTML');
  assert.ok(text.includes(base.link), 'missing from the text');
});

test('the deposit is offered as a way to start, never as money owed', () => {
  // Nothing is owed until they accept, and a figure labelled due on a quote
  // nobody has agreed to is what generates the phone call.
  const { html } = buildQuoteLinkEmail(base);
  assert.match(html, /Deposit to get started/);
  assert.ok(!/due now/i.test(html));
});

test('it says how long the link lasts', () => {
  // A link that quietly stops working reads as a broken system rather than an
  // expired one.
  const { html, text } = buildQuoteLinkEmail(base);
  assert.match(html, /works for 30 days/);
  assert.match(text, /works for 30 days/);
});

test('NAMES ARE ESCAPED — this is HTML sent to a third party', () => {
  const { html } = buildQuoteLinkEmail({ ...base, customerName: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<script>'), 'a typed name must not become markup');
  assert.match(html, /&lt;script&gt;/);
});

test('a quote with no number, title or deposit still reads properly', () => {
  const { subject, html, text } = buildQuoteLinkEmail({
    companyName: 'Black Phoenix Builds',
    total: 0,
    link: base.link,
    expiresInDays: 30,
  });
  assert.equal(subject, 'Your quote from Black Phoenix Builds');
  assert.ok(html.includes(base.link));
  assert.ok(!/\$0\.00/.test(html), 'an absent total must not print as zero');
  assert.ok(!/undefined|NaN/.test(html + text));
});

test('an unnamed customer is greeted without a gap where the name was', () => {
  const { html, text } = buildQuoteLinkEmail({ ...base, customerName: '' });
  assert.match(html, /Hi,/);
  assert.match(text, /^Hi,/);
  assert.ok(!/Hi \s*,/.test(text));
});

test('a silly expiry is clamped rather than printed', () => {
  for (const days of [0, -5, NaN as any]) {
    const { html } = buildQuoteLinkEmail({ ...base, expiresInDays: days });
    assert.ok(!/works for (0|-5|NaN) days/.test(html), String(days));
  }
});

/* ── who the email is sent to, and who it is NOT ────────────────────────── */

import { readFileSync } from 'node:fs';

test('A PREVIEW DOES NOT EMAIL THE CUSTOMER', () => {
  /*
   * `generate-link` began sending this email on 2026-11-29. "Preview as
   * customer" in the quote editor calls that same route — and did not say it
   * was a preview, so from that deploy until this test every preview sent the
   * customer their quote: a link, a price and a deposit request they had not
   * been shown on purpose, from a button whose whole promise is that it only
   * looks.
   *
   * Asserted at the call site rather than on the route, because the route is
   * right: sending is the default, and a caller that must not send has to say
   * so.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  const call = editor.slice(editor.indexOf('const handlePreviewAsCustomer'));
  const body = call.slice(0, call.indexOf('});') + 3);
  assert.match(body, /quotes\/generate-link/);
  assert.match(body, /notify: false/, 'the preview must opt out of the email');
});

test('and the route sends unless a caller opts out', () => {
  // The default is the point: a quote link that is minted and not sent is how
  // customers were left waiting while the pipeline announced "Quote sent!".
  const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  assert.match(server, /if \(body\.notify === false\)/);
  assert.match(server, /Not sent: the caller asked for the link only\./);
});

test('THE QUOTE EDITOR CAN SEND IT — there was no such control', () => {
  /*
   * Eric, 2026-11-29: "i see it in the quote editor but i dont see where i can
   * send the deposit request."
   *
   * Because there was nowhere. The editor had three controls that each sound
   * like the answer: "Email customer" sends the PDF, "View as customer" opens
   * a tab and emails nobody, "Send to Customer" records `status: sent` and
   * sends nothing. The only button on the platform that emailed the
   * signing-and-deposit link lived on the pipeline card — so a quote with no
   * pipeline card could not be sent at all, which is exactly the state the
   * demo quote was in.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  const call = editor.slice(editor.indexOf('const handleSendQuoteLink'));
  const body = call.slice(0, call.indexOf('\n  };'));

  assert.match(body, /quotes\/generate-link/, 'it asks the route that actually sends');
  assert.ok(!/notify: false/.test(body), 'and does NOT opt out of the email');
  assert.match(body, /markQuoteSent\(\)/, 'then records the quote as sent');

  // The email must succeed before the record is marked: a quote recorded as
  // sent that the customer never got leaves Eric waiting on a reply to
  // something that never arrived.
  assert.ok(
    body.indexOf('generate-link') < body.indexOf('markQuoteSent()'),
    'the email goes first, the record second',
  );

  // A failure is reported as one, with the link kept recoverable.
  assert.match(body, /clipboard/, 'a failed send leaves the link in hand');

  // And the button is wired to it.
  assert.match(editor, /onClick=\{handleSendQuoteLink\}/);
});
