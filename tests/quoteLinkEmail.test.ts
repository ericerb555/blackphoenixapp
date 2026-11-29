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
