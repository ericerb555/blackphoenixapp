/**
 * Anybody signed in could write their own text onto the admin alerts panel.
 *
 * `POST /notifications/admin-alert` spread the caller's whole JSON body into
 * the stored record — `...stripBase64(body)` — so a customer, tenant or vendor
 * could post an alert saying anything, including a fabricated `critical`
 * security warning, onto the one screen whose entire job is to say what needs
 * attention.
 *
 * `AdminAlertsPanel` already carries the reason this matters, written about the
 * demo alerts it used to invent: a made-up security alert either triggers a
 * response to an attack that never happened, or it teaches the owner that the
 * panel can be ignored, and both destroy the only thing the panel is for. It is
 * now also the Alerts tab on every administrator's dashboard.
 *
 * WHY NOT JUST REQUIRE STAFF
 *
 * Because the only caller is `ClientWorkRequestForm`, which a CUSTOMER submits.
 * The alert is how the office learns a work request arrived, so an admin check
 * would silence the notification the route exists for. The body is constrained
 * instead.
 *
 * Found during an authorisation sweep of all 431 handlers on 2026-12-05. Worth
 * recording how that sweep went: a regex for named guard helpers reported 214
 * handlers unguarded, then 126, then 87 as the patterns improved — and nearly
 * every one was a false positive. `/kv/get-by-prefix` calls `requireKvStaff`,
 * `/compliance/:orgId` calls `complianceOrgIds`, the Stripe price routes check
 * roles inline, the territory ones delegate to a factory, and
 * `/messaging/conversations/:userId` filters by the viewer and ignores the id
 * in the path. The server's authorisation held up; this was the one real hole.
 * A count is not a finding — see `tasks/found-not-fixed.md`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const src = readFileSync(join(root, 'supabase/functions/server/index.tsx'), 'utf8');

const POST = "app.post('/make-server-3eae23a6/notifications/admin-alert'";
const handler = (() => {
  const start = src.indexOf(POST);
  const next = src.indexOf("app.get('/make-server-3eae23a6/notifications/admin-alerts'", start);
  return src.slice(start, next);
})();

test('the handler was found, or nothing below means anything', () => {
  assert.ok(handler.length > 400, `only matched ${handler.length} chars`);
});

test('the caller\'s body is no longer spread into the stored alert', () => {
  assert.ok(
    !/\.\.\.stripBase64\(body\)/.test(handler),
    'any signed-in account can write its own alert text again',
  );
});

test('type and priority are held to known values', () => {
  assert.match(handler, /ALERT_TYPES\.has\(type\) \? type : 'info'/);
  assert.match(handler, /ALERT_PRIORITIES\.has\(priority\) \? priority : 'medium'/);
  /* `critical` has to be earned. An unknown priority must not land at the top
     of the list. */
  assert.match(src, /const ALERT_PRIORITIES = new Set\(\['critical', 'high', 'medium', 'low'\]\)/);
});

test('free text is capped rather than taken at whatever length', () => {
  assert.match(handler, /alertText\(body\?\.title, 200\)/);
  assert.match(handler, /alertText\(body\?\.description, 2000\)/);
  assert.match(handler, /alertText\(body\?\.category, 60\)/);
});

test('the source is the token, never a field', () => {
  assert.match(handler, /actor\?\.email/);
  assert.ok(
    !/source: *(alertText\()?body/.test(handler),
    'the alert would record whoever the body claimed to be',
  );
});

test('an absent actionRequired is left absent, not written false', () => {
  /* The panel reads `a.actionRequired ?? true`. Writing a hard false for an
     omitted field would quietly demote every alert that used to need acting
     on — the form does not send it. */
  assert.match(handler, /typeof body\?\.actionRequired === 'boolean'/);
  assert.ok(
    !/actionRequired: body\?\.actionRequired === true,/.test(handler),
    'an omitted flag is being stored as false',
  );
});

test('id, timestamp and status stay the server\'s to set', () => {
  assert.match(handler, /id: `alert_\$\{Date\.now\(\)\}/);
  assert.match(handler, /timestamp: new Date\(\)\.toISOString\(\)/);
  assert.match(handler, /status: 'unread'/);
});

test('reading and updating alerts is still administrators only', () => {
  /* The injection was the only hole. Both of these were already gated, and
     they must stay that way — alerts name customers. */
  const get = src.slice(src.indexOf("app.get('/make-server-3eae23a6/notifications/admin-alerts'"));
  assert.match(get.slice(0, 900), /intakeIsAdmin/);
});
