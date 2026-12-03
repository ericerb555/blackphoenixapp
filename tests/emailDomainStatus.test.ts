/**
 * Whether the platform can send email, read off the provider's own answer.
 *
 * WHAT HAPPENED, which is why this is tested rather than eyeballed:
 *
 *   21 Nov 14:22  Your estimate QT-20261110-7345        sent
 *   25 Nov 18:08  Your estimate QT-20261121-8218 …      failed ×5
 *   "Resend responded 403: The send.theblackphoenixcompany.com domain is
 *    not verified."
 *
 * Eric pressed send five times in four minutes and the customer received
 * nothing. Every DNS record Resend asks for was live and correct; the domain
 * had simply stopped being verified at the provider, and nothing in this
 * application would have said so. It was found four days later in a log.
 *
 * The two failures this file exists to prevent are opposite: reporting a
 * refused domain as fine, and reporting a provider we could not reach as
 * broken. The second is the one that gets a check ignored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDomainStatus, sendingDomain } from '../supabase/functions/server/emailDomainStatus.ts';

/* ── reading the address ────────────────────────────────────────────────── */

test('the domain comes off the address, in both spellings used here', () => {
  // Call sites pass a bare address and a display-name form, interchangeably.
  assert.equal(sendingDomain('quotes@send.theblackphoenixcompany.com'), 'send.theblackphoenixcompany.com');
  assert.equal(sendingDomain('Black Phoenix Builds <quotes@send.theblackphoenixcompany.com>'), 'send.theblackphoenixcompany.com');
  assert.equal(sendingDomain('  QUOTES@Send.Example.COM.  '), 'send.example.com');
});

test('nonsense in gives an empty domain, not a crash', () => {
  for (const bad of ['', '   ', 'not-an-address', null, undefined, 42, {}]) {
    assert.equal(sendingDomain(bad as any), '', JSON.stringify(bad));
  }
});

/* ── the verdict ────────────────────────────────────────────────────────── */

const FROM = 'quotes@send.theblackphoenixcompany.com';
const listed = (status: string, name = 'send.theblackphoenixcompany.com', records?: any[]) =>
  ({ data: [{ name, status, ...(records ? { records } : {}) }] });

test('VERIFIED is the only state that can send', () => {
  const v = readDomainStatus(listed('verified'), FROM);
  assert.equal(v.state, 'verified');
  assert.equal(v.canSend, true);
  assert.match(v.summary, /verified and can send/);
});

test('THE REAL OUTAGE: not verified reads as cannot send, and says where to fix it', () => {
  for (const status of ['pending', 'not_started', '']) {
    const v = readDomainStatus(listed(status), FROM);
    assert.equal(v.canSend, false, status);
    assert.equal(v.state, 'pending', status);
    assert.match(String(v.action), /resend\.com\/domains/, status);
  }
});

test('a failed verification says to re-run it, and to re-add if the DNS is already live', () => {
  // This is the case that actually happened: correct DNS, unverified domain.
  const v = readDomainStatus(listed('failed'), FROM);
  assert.equal(v.state, 'failed');
  assert.equal(v.canSend, false);
  assert.match(String(v.action), /re-run the check/);
  assert.match(String(v.action), /delete the domain and add it again/);
});

test('A PARENT DOMAIN DOES NOT AUTHORISE A SUBDOMAIN, and the message says so', () => {
  // The likely misconfiguration, and the one a suffix match would have hidden:
  // records under the parent, app sending from the subdomain.
  const v = readDomainStatus(listed('verified', 'theblackphoenixcompany.com'), FROM);
  assert.equal(v.state, 'missing');
  assert.equal(v.canSend, false);
  assert.match(String(v.action), /parent domain does not authorise a subdomain/);
  assert.match(String(v.action), /Add send\.theblackphoenixcompany\.com/);
});

test('a domain the provider has never heard of is missing, not broken DNS', () => {
  const v = readDomainStatus({ data: [] }, FROM);
  assert.equal(v.state, 'missing');
  assert.equal(v.canSend, false);
  assert.match(v.summary, /not set up with the mail provider/);
});

test('UNREACHABLE PROVIDER IS `unknown`, AND DOES NOT RAISE AN ALARM', () => {
  // The whole value of this check is that it is believed. A network blip that
  // claims the mail is down is how a check gets ignored, and how the outage
  // above lasts four days anyway.
  const v = readDomainStatus(null, FROM, 'Could not reach the mail provider: timeout');
  assert.equal(v.state, 'unknown');
  assert.equal(v.canSend, true, 'unknown must not read as broken');
  assert.match(v.summary, /Could not check/);
});

test('no sending address configured is reported, and cannot send', () => {
  const v = readDomainStatus(listed('verified'), '');
  assert.equal(v.state, 'unknown');
  assert.equal(v.canSend, false);
  assert.match(String(v.action), /FROM_EMAIL/);
});

test('a changed envelope from the provider does not read as a broken domain', () => {
  // `data`, a bare array, or something else entirely — a provider renaming its
  // envelope must not announce that our mail is down.
  assert.equal(readDomainStatus([{ name: 'send.theblackphoenixcompany.com', status: 'verified' }], FROM).canSend, true);
  assert.equal(readDomainStatus({ domains: [{ name: 'send.theblackphoenixcompany.com', status: 'verified' }] }, FROM).canSend, true);
  // An unrecognised shape is "missing" rather than "verified" — it cannot
  // claim sending works, but it names the domain and the fix.
  const odd = readDomainStatus({ whatever: true }, FROM);
  assert.equal(odd.canSend, false);
  assert.equal(odd.domain, 'send.theblackphoenixcompany.com');
});

test('the records still pending are listed, so the fix is visible', () => {
  const v = readDomainStatus(listed('pending', 'send.theblackphoenixcompany.com', [
    { type: 'MX', name: 'send', status: 'verified' },
    { type: 'TXT', name: 'resend._domainkey', status: 'pending' },
  ]), FROM);
  assert.deepEqual(v.pendingRecords, ['TXT resend._domainkey']);
});

test('NO VERDICT EVER CARRIES A CREDENTIAL', () => {
  // This is surfaced on a screen and logged. The provider's key must not be
  // reachable through it even by accident — the module never sees one.
  const v = readDomainStatus(listed('pending'), FROM, 'The mail provider answered 401.');
  const text = JSON.stringify(v);
  assert.ok(!/re_[A-Za-z0-9]/.test(text), 'no Resend key shape');
  assert.ok(!/Bearer/.test(text));
});
