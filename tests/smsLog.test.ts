/**
 * EVERY TEXT IS WRITTEN DOWN, INCLUDING THE ONES WE REFUSED TO SEND.
 *
 * `tasks/found-not-fixed.md`, found 2026-12-01: there was no `sms_log`. Email
 * has `email_log:` and the standing rule is to read it before trusting a
 * "sent"; a text left one `console.log` line that ages out of the edge logs.
 * So nothing could answer "did Michael get the text about his draw?", and on
 * the day A2P 10DLC clears nothing would show that sends had started working.
 *
 * Two halves are pinned here. The record itself is pure and tested directly.
 * The WRITE is in `sendSms.ts`, which owns the key-value store and cannot be
 * imported by this runner, so it is held by reading the source — the same way
 * every other store-touching rule in this suite is held.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSmsLogRecord, smsLogKey, SMS_LOG_PREFIX,
} from '../supabase/functions/server/smsLog.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const sender = read('supabase/functions/server/sendSms.ts');
const routes = read('supabase/functions/server/smsConsentRoutes.ts');

/* ── the row ─────────────────────────────────────────────────────────────── */

test('a sent text keeps the number, the message and the provider id', () => {
  const row = buildSmsLogRecord({
    to: '+16035081288',
    text: 'Your deposit was received. — Black Phoenix',
    category: 'transactional',
    status: 'sent',
    providerId: 'bird-abc123',
    source: 'payments/deposit-receipt',
    now: new Date('2026-12-15T22:30:00.000Z'),
  });
  /* The number is NOT masked: the only question anybody asks of this log is
     whether THIS person got it. The route that reads it is admin-only for
     exactly that reason. */
  assert.equal(row.to, '+16035081288');
  assert.equal(row.text, 'Your deposit was received. — Black Phoenix');
  assert.equal(row.status, 'sent');
  assert.equal(row.providerId, 'bird-abc123');
  assert.equal(row.error, null);
  assert.equal(row.source, 'payments/deposit-receipt');
  assert.equal(row.sentAt, '2026-12-15T22:30:00.000Z');
});

test('a refusal is a row, not an absence', () => {
  /* The line that answers a complaint: we did not text them because they
     asked us not to. It is only provable if it was written down. */
  const row = buildSmsLogRecord({
    to: '+16035551234',
    text: 'Spring gutter cleaning, 10% off',
    category: 'marketing',
    status: 'blocked',
    error: 'this number replied STOP',
  });
  assert.equal(row.status, 'blocked');
  assert.equal(row.error, 'this number replied STOP');
  assert.equal(row.providerId, null);
});

test('a failure keeps why, so a dead sender is visible', () => {
  const row = buildSmsLogRecord({
    to: '+16035551234',
    text: 'Your technician is on the way',
    category: 'transactional',
    status: 'failed',
    error: 'Bird E12014: sender not registered',
  });
  assert.equal(row.status, 'failed');
  assert.match(row.error || '', /E12014/);
});

test('rubbish in does not become rubbish stored', () => {
  const row = buildSmsLogRecord({
    to: null, text: undefined, category: '', status: 'failed',
  });
  assert.equal(row.to, '');
  assert.equal(row.text, '');
  /* A category is always something: the consent rules are keyed on it. */
  assert.equal(row.category, 'transactional');
  assert.equal(row.error, null);
});

test('a novel is capped rather than stored whole', () => {
  /* Four times the longest text this platform sends. An unbounded write is how
     one row becomes the reason a prefix read times out. */
  const row = buildSmsLogRecord({
    to: '+16035551234', text: 'x'.repeat(9000), category: 'transactional', status: 'sent',
  });
  assert.equal(row.text.length, 2000);
});

test('the key sorts chronologically, like the email log it mirrors', () => {
  const early = buildSmsLogRecord({
    to: '+1', text: 'a', category: 'transactional', status: 'sent',
    now: new Date('2026-12-15T08:00:00.000Z'),
  });
  const late = buildSmsLogRecord({
    to: '+1', text: 'b', category: 'transactional', status: 'sent',
    now: new Date('2026-12-15T09:00:00.000Z'),
  });
  assert.ok(smsLogKey(early).startsWith(SMS_LOG_PREFIX));
  assert.ok(smsLogKey(early) < smsLogKey(late), 'the newest row must sort last');
});

/* ── the write, at the one door ──────────────────────────────────────────── */

test('every outcome is recorded, and the refusal before the send', () => {
  /* `sendTextMessage` is the only way a text leaves this platform, so one
     write here covers every caller. */
  assert.match(sender, /await record\(to, text, category, "blocked", \{ error: permission\.reason, source \}\);/);
  assert.match(sender, /result\.ok \? "sent" : "failed"/);
  assert.match(sender, /providerId: result\.id/);
});

test('a log that cannot be written never fails a send', () => {
  /* The log is evidence, not part of the transaction. Somebody waiting on an
     emergency page must not be told the text failed because a row did not
     save. */
  const from = sender.indexOf('async function record(');
  const body = sender.slice(from, sender.indexOf('export async function sendTextMessage'));
  assert.match(body, /try \{/);
  assert.match(body, /catch \(err\) \{/);
  assert.match(body, /console\.error/);
  assert.ok(!/throw/.test(body), 'the recorder must not throw into the send path');
});

/* ── and who may read it ─────────────────────────────────────────────────── */

test('the log is administrator-only', () => {
  /* Each row carries a customer's number and what we said to them. A company
     role is not permission to read about customers. */
  const from = routes.indexOf('smsConsentRouter.get(`${PREFIX}/sms/log`');
  const body = routes.slice(from, from + 1200);
  assert.match(body, /if \(!await isAdminRequest\(c\)\)/);
  assert.match(body, /Administrator access is required\./);
  assert.ok(!/isStaffRequest/.test(body), 'staff is the wrong bar for customer contact details');
});

test('the log can be asked about one number', () => {
  const from = routes.indexOf('smsConsentRouter.get(`${PREFIX}/sms/log`');
  const body = routes.slice(from, from + 1600);
  /* "Did Michael get the text about his draw?" is asked about a person. The
     last ten digits, so +1 and formatting do not decide the answer. */
  assert.match(body, /phone\.slice\(-10\)/);
  assert.match(body, /rows\.sort\(/);
});
