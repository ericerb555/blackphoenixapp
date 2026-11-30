/**
 * A staff notification has to be visible INSIDE the application.
 *
 * Eric, 2026-11-30: "in the command center we dont have enough notifications
 * that we can see in the app once this happens".
 *
 * WHAT WAS WRONG. `notifyStaff` was email only. It resolved recipients,
 * posted to Resend and wrote a delivery log — and nothing it did was visible
 * in the app. So when Denise accepted a quote and paid a deposit, the screen
 * Eric runs the company from showed nothing, and both routes to finding out
 * were broken at the same time: no recipient is subscribed to most events,
 * and the sending domain has been unverified since 25 November.
 *
 * Two failure modes are asserted here, and they are the ones that matter:
 * the in-app record must be written BEFORE the email is attempted, and it
 * must survive every early return — because "nobody is subscribed" and "the
 * mail provider refused it" are precisely the cases where the alert is the
 * only thing left.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* Normalised — see the note in cardFeeAgrees.test.ts. */
const staff = readFileSync('supabase/functions/server/staff-notifications.tsx', 'utf8')
  .split('\r\n').join('\n');

test('THE IN-APP RECORD IS WRITTEN BEFORE THE EMAIL IS ATTEMPTED', () => {
  const body = staff.slice(staff.indexOf('export async function notifyStaff('));
  const alertAt = body.indexOf('await recordInAppAlert(');
  const recipientsAt = body.indexOf('recipients = await recipientsForEvent(event);');
  const resendAt = body.indexOf('api.resend.com');

  assert.ok(alertAt > 0, 'notifyStaff records an in-app alert');
  assert.ok(alertAt < recipientsAt, 'before the recipient lookup can return nothing');
  assert.ok(alertAt < resendAt, 'and before the mail provider can refuse it');
});

test('and it cannot be taken down by its own failure', () => {
  // A failed alert write must not stop an email that might have got through.
  assert.match(staff, /await recordInAppAlert\(event, payload\)\.catch\(/);
});

test('IT WRITES BOTH PLACES THE APP READS', () => {
  /*
   * `admin_alerts` is what the Admin Alerts panel on the owner's dashboard
   * lists; `notif_inbox:<email>` is what the bell in each portal reads.
   * Writing one and not the other is how a notification exists and still is
   * not seen.
   */
  const fn = staff.slice(staff.indexOf('async function recordInAppAlert('));
  const body = fn.slice(0, fn.indexOf('\nexport async function notifyStaff('));
  assert.match(body, /kv\.set\('admin_alerts',/);
  assert.match(body, /notif_inbox:\$\{String\(email\)\.toLowerCase\(\)\}/);
});

test('both lists are capped', () => {
  // An unbounded list in the key store is a record that eventually fails to
  // write at all, which would lose the alert it was trying to keep.
  const fn = staff.slice(staff.indexOf('async function recordInAppAlert('));
  const body = fn.slice(0, fn.indexOf('\nexport async function notifyStaff('));
  assert.match(body, /\.slice\(0, 200\)/, 'admin_alerts keeps 200');
  assert.match(body, /\.slice\(0, 100\)/, 'an inbox keeps 100');
});

test('money and decisions are high priority; the rest is not', () => {
  // Thirty call sites each guessing at urgency is how everything becomes
  // urgent and the badge stops meaning anything.
  assert.match(staff, /const HIGH_PRIORITY_EVENTS: StaffNotificationEvent\[\] = \[/);
  const list = staff.slice(staff.indexOf('HIGH_PRIORITY_EVENTS: StaffNotificationEvent[] = ['));
  const decl = list.slice(0, list.indexOf('];'));
  assert.match(decl, /'payment'/);
  assert.match(decl, /'emergency'/);
  assert.ok(!/'signup'/.test(decl), 'a sign-up is not an emergency');
});

test('THE COMMAND CENTRE BADGE IS A REAL COUNT, not the number three', () => {
  /*
   * It was the literal string '3' — it said three whether there were none,
   * one or ninety. The one number on that screen whose job is to say
   * "something needs you" was decoration, and a badge that never moves is a
   * badge you stop looking at.
   */
  const dash = readFileSync('src/app/pages/OwnersDashboard.tsx', 'utf8');
  assert.ok(!/label: 'Admin Alerts', icon: Bell, badge: '3'/.test(dash), 'the hardcoded 3 is gone');
  assert.match(dash, /badge: unreadAlerts \|\| undefined/, 'undefined so the chip hides at zero');
  assert.match(dash, /notifications\/admin-alerts/, 'and it comes from the alerts route');
  // A failed poll must leave the count alone rather than drop it to zero —
  // "nothing needs you" at the wrong moment is the expensive failure.
  const poll = dash.slice(dash.indexOf('const [unreadAlerts, setUnreadAlerts]'));
  assert.match(poll.slice(0, 1400), /catch \{/);
});
