/**
 * EVERY MAIL THIS PLATFORM SENDS CAN BE MATCHED TO ITS DELIVERY.
 *
 * `tasks/found-not-fixed.md`, 2026-12-02, chasing why Joshua Parson could not
 * sign in: he was invited three times, all three tokens were unused, and
 * nothing anywhere said whether a single one of those emails arrived. The
 * invite path was fixed that week — it reads Resend's response on the success
 * path too and records the row the delivery webhook scans.
 *
 * **The Email Center had the identical bug and was not fixed with it.** It read
 * `res.text()` only when the send FAILED, so every `email_log:` row carried no
 * message id, and `recordMatches` keys on exactly that. A delivery event for
 * one of those sends was answered "no matching send" and dropped — which looks
 * from outside like the webhook not working.
 *
 * Two halves here: the send keeps the id, and the webhook looks in both logs.
 *
 * WHAT IS STILL NOT DONE, and it is not code: the endpoint
 * `https://plzsvzwwcdopnawtiwzm.supabase.co/functions/v1/resend-webhooks` has
 * to be registered in the Resend dashboard. 79 notification rows, zero with a
 * `delivery` block, checked 2026-12-19. Until Eric registers it, nothing
 * records — and when he does, both logs are ready rather than one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordMatches, applyResendEvent } from '../supabase/functions/server/resendDelivery.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const center = read('supabase/functions/server/email-center.tsx');
const server = read('supabase/functions/server/index.tsx');

/* ── the send keeps what the webhook needs ───────────────────────────────── */

test('the Email Center reads the response on the success path too', () => {
  assert.match(center, /providerBody = await res\.text\(\)\.catch\(\(\) => ''\);/);
  assert.match(center, /providerResponse: providerBody \|\| undefined,/);
  /* The old shape: the body was read inside the `!res.ok` branch, so a
     successful send discarded the only thing that identifies it. */
  assert.ok(
    !/if \(!res\.ok\) \{\n      status = 'failed';\n      const e = await res\.text\(\);/.test(center),
    'the body is being read only on failure again',
  );
});

test('a recorded row is matchable by the id in that body', () => {
  /* What Resend answers, and what the webhook is handed later. */
  const row = {
    id: '1766100000000_ab12cd',
    to: 'josh@example.test',
    subject: 'Your portal invitation',
    status: 'sent',
    providerResponse: JSON.stringify({ id: 'f1b2c3d4-0000-4444-8888-99aabbccddee' }),
  };
  assert.equal(recordMatches(row, 'f1b2c3d4-0000-4444-8888-99aabbccddee'), true);
  assert.equal(recordMatches(row, 'some-other-id'), false);
  /* And the row as it was BEFORE this change — no body kept — matches nothing,
     which is the defect stated as a test. */
  assert.equal(recordMatches({ ...row, providerResponse: undefined }, 'f1b2c3d4-0000-4444-8888-99aabbccddee'), false);
});

test('a bounce on an Email Center row still says who it was to', () => {
  /* The notification log calls it `recipients`; this one calls it `to`. */
  const updated = applyResendEvent(
    { id: 'x', to: 'josh@example.test', status: 'sent', providerResponse: '{"id":"abc"}' },
    { type: 'email.bounced', created_at: '2026-12-19T10:00:00Z', data: { bounce: { message: 'mailbox full' } } } as any,
  );
  assert.ok(updated, 'a bounce must record something');
  assert.equal(updated.status, 'bounced');
  assert.equal(updated.delivery.to, 'josh@example.test');
  assert.match(updated.delivery.detail, /mailbox full/);
});

/* ── the webhook looks in both logs ──────────────────────────────────────── */

test('the webhook scans the notification log AND the email log', () => {
  assert.match(server, /for \(const prefix of \['staff_notification_log:', 'email_log:'\]\)/);
  assert.ok(
    !/const rows = \(await kv\.getByPrefix\('staff_notification_log:'\)\) \|\| \[\];/.test(server),
    'it is back to scanning one log, so the other is silently dropped',
  );
});

test('the update goes back to the key it came from', () => {
  /*
   * `email_log:` keys are `{sentAt}_{id}`, not `{id}`. Rebuilding one from the
   * row's id would write a SECOND row and leave the original saying `sent` —
   * the webhook would look like it worked and the log would still be wrong.
   */
  assert.match(server, /`email_log:\$\{match\.sentAt\}_\$\{match\.id\}`/);
  assert.match(server, /`staff_notification_log:\$\{match\.id\}`/);
});
