/**
 * D7: a settings screen that reported success for work it did not do.
 *
 * `tasks/subscriptions-audit-2026-11-30.md`, D7: *"`SubscriptionHubSettings` is
 * a ~900-line settings screen whose `handleSave` does
 * `localStorage.setItem('subscription_hub_settings', …)` and then shows
 * **"Settings saved successfully!"**. Nothing on the server reads that key."*
 *
 * So every toggle on it — dunning, proration, trial length, grace periods, the
 * cancellation ones — was saved to the browser of whoever pressed the button,
 * invisible to the server, gone on another device, and announced as a success
 * to an administrator setting billing policy.
 *
 * TWO PROBLEMS IN ONE SENTENCE, and they needed separating:
 *
 *   1. the settings were not stored anywhere the platform could read
 *   2. most of them have no code behind them at all
 *
 * These tests hold the fix for (1), the honesty about (2), and the one field
 * that is now genuinely wired: the dunning window the portal freeze measures.
 *
 * THE DEFAULTS ARE THE DANGEROUS PART. The old screen offered a 3-day grace
 * period while `accountStanding.ts` enforced 15 — "Eric's number, not a
 * default". An administrator who opened that screen and pressed save with the
 * box untouched would have cut the freeze window from fifteen days to three
 * without intending anything. A default that disagrees with the running code
 * turns the first save into a silent policy change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_SUBSCRIPTION_SETTINGS,
  DELIBERATELY_NOT_WIRED,
  IN_FORCE,
  SUBSCRIPTION_SETTINGS_KEY,
  forgetCachedSubscriptionSettings,
  readSubscriptionSettings,
  sanitiseSubscriptionSettings,
  settingPaths,
  settingStatus,
} from '../supabase/functions/server/subscriptionSettings.ts';
import { GRACE_DAYS, accountStanding } from '../supabase/functions/server/accountStanding.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

/* ── the defaults match the running code ─────────────────────────────────── */

test('the default grace period IS the one the freeze enforces', () => {
  assert.equal(DEFAULT_SUBSCRIPTION_SETTINGS.billing.grace_period_days, GRACE_DAYS);
  assert.equal(GRACE_DAYS, 15, "Eric's number");
});

test('no invented company details', () => {
  /*
   * The old defaults carried `company_name: 'My Company'` and
   * `support_email: 'support@company.com'`. A support address that goes
   * nowhere is worse than an empty field — the same reason this repository's
   * seed employees and seed payroll runs were deleted rather than kept.
   */
  assert.equal(DEFAULT_SUBSCRIPTION_SETTINGS.general.company_name, '');
  assert.equal(DEFAULT_SUBSCRIPTION_SETTINGS.general.support_email, '');
  const screen = read('src/app/components/SubscriptionHubSettings.tsx');
  /* Comments again: both old values are quoted in them as the record. */
  const code = screen.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/support@company\.com/.test(code), 'the screen still offers an invented support address');
  assert.ok(!/'My Company'/.test(code), 'the screen still names a company nobody is');
});

/* ── stored on the server, and nowhere else ──────────────────────────────── */

test('the screen reads and writes the server, not the browser', () => {
  const screen = read('src/app/components/SubscriptionHubSettings.tsx');
  assert.match(screen, /\/subscription-settings`/, 'the screen does not call the server at all');
  assert.match(screen, /method: 'PUT'/);
  /*
   * And localStorage is not read as a fallback. A value cached in one browser
   * winning over the saved one is the same fault wearing a different hat.
   */
  assert.ok(
    !/localStorage\.(getItem|setItem)\('subscription_hub_settings'/.test(screen),
    'the browser copy is still in play',
  );
});

test('it no longer announces a success it cannot vouch for', () => {
  const screen = read('src/app/components/SubscriptionHubSettings.tsx');
  /*
   * Comments stripped first: the old message is quoted in them deliberately,
   * as the record of what this screen used to claim. What matters is that
   * nothing SHOWS it any more.
   */
  const code = screen.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/Settings saved successfully/.test(code), 'the old message is still shown');
  assert.ok(!/alert\(/.test(code), 'a browser modal blocks everything behind it; use a toast');
  /* What it says instead is counted on the server. */
  assert.match(screen, /are read by the platform today/);
  assert.match(screen, /json\.recordedOnly/);
});

test('an import loads the form and does not claim to be policy', () => {
  const screen = read('src/app/components/SubscriptionHubSettings.tsx');
  assert.match(screen, /Press Save to put it in force/);
  assert.ok(!/Settings imported successfully/.test(screen));
});

test('the routes are administrator only, both ways', () => {
  const server = read('supabase/functions/server/index.tsx');
  const block = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/subscription-settings'"),
    server.indexOf("/*\n * THE MAINTENANCE PLAN WEBHOOK IS NOT HERE"),
  );
  assert.ok(block.length > 800, 'the routes are not there');
  assert.equal((block.match(/isAdminRequest\(c\)/g) || []).length, 2, 'both routes must check');
  assert.match(block, /sanitiseSubscriptionSettings/, 'the browser body is written through unchecked');
  assert.match(block, /forgetCachedSubscriptionSettings\(\)/, 'the saver would read a stale cache');
});

/* ── what it governs, said truthfully ────────────────────────────────────── */

test('the in-force list names what reads each field', () => {
  assert.ok(IN_FORCE['billing.grace_period_days'], 'the one wired field is not listed');
  assert.match(IN_FORCE['billing.grace_period_days'], /accountStanding/);
  for (const [path, note] of Object.entries(IN_FORCE)) {
    assert.ok(settingPaths().includes(path), `${path} is not a field on this screen`);
    assert.ok(note.length > 20, `${path} says nothing useful about what reads it`);
  }
});

test('every field has a status, and the default is honest', () => {
  const paths = settingPaths();
  assert.ok(paths.length > 25, 'the field list did not build');
  assert.equal(settingStatus('billing.grace_period_days').inForce, true);
  assert.equal(settingStatus('notifications.send_welcome_email').inForce, false);
  assert.match(settingStatus('notifications.send_welcome_email').note, /Nothing reads it yet/);
});

test('allow_cancellations is recorded and deliberately never enforced', () => {
  /*
   * The audit's own argument: a subscriber who cannot stop paying raises a
   * chargeback instead, which is what D3 was fixed to avoid. So this one is
   * not "not built yet" — it is a decision, and the reason is written down.
   */
  const note = DELIBERATELY_NOT_WIRED['advanced.allow_cancellations'];
  assert.ok(note, 'the reason is not recorded');
  assert.match(note, /chargeback/);
  assert.equal(settingStatus('advanced.allow_cancellations').inForce, false);
  /* And nothing in the cancel route consults it. */
  const server = read('supabase/functions/server/index.tsx');
  const cancel = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/plan/cancel'"),
    server.indexOf("app.post('/make-server-3eae23a6/plan/resume'"),
  );
  assert.ok(!/allow_cancellations/.test(cancel), 'a customer could be refused their own cancellation');
});

/* ── validation, because one of these numbers is a lockout ───────────────── */

test('the grace period cannot be set to zero', () => {
  /* Zero would freeze an account the instant a card bounced, which this
     codebase argues against everywhere it comes up. */
  const out = sanitiseSubscriptionSettings({ billing: { grace_period_days: 0 } });
  assert.equal(out.billing.grace_period_days, 1);
  assert.equal(sanitiseSubscriptionSettings({ billing: { grace_period_days: 9000 } }).billing.grace_period_days, 120);
  assert.equal(
    sanitiseSubscriptionSettings({ billing: { grace_period_days: 'soon' } }).billing.grace_period_days,
    GRACE_DAYS,
    'nonsense must fall back to the running policy, not to zero',
  );
});

test('a webhook url the server would be asked to call is checked', () => {
  const ok = sanitiseSubscriptionSettings({ advanced: { webhook_url: 'https://hooks.example.com/x' } });
  assert.equal(ok.advanced.webhook_url, 'https://hooks.example.com/x');
  for (const bad of ['http://hooks.example.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://192.168.1.4/admin', 'not a url']) {
    assert.equal(
      sanitiseSubscriptionSettings({ advanced: { webhook_url: bad } }).advanced.webhook_url,
      '',
      `${bad} should not survive`,
    );
  }
});

test('unknown keys are dropped and the shape always comes back whole', () => {
  const out = sanitiseSubscriptionSettings({ billing: { grace_period_days: 20, nonsense: true }, extra: 1 });
  assert.equal(out.billing.grace_period_days, 20);
  assert.equal((out as any).extra, undefined);
  assert.equal((out.billing as any).nonsense, undefined);
  /* Every section present even from an empty body, so no caller has to guard. */
  const empty = sanitiseSubscriptionSettings(null);
  assert.deepEqual(Object.keys(empty).sort(), ['advanced', 'billing', 'general', 'notifications', 'tax']);
});

test('a billing cycle is one of three, whatever the browser sends', () => {
  assert.equal(sanitiseSubscriptionSettings({ general: { default_billing_cycle: 'annual' } }).general.default_billing_cycle, 'annual');
  assert.equal(sanitiseSubscriptionSettings({ general: { default_billing_cycle: 'weekly' } }).general.default_billing_cycle, 'monthly');
});

/* ── and the field that is actually wired ────────────────────────────────── */

test('the freeze measures the window the owner set', () => {
  const past = new Date('2026-11-25T12:00:00Z').toISOString();
  const now = new Date('2026-12-01T12:00:00Z');
  const grant = { lastSubscriptionStatus: 'past_due', pastDueSince: past };

  /* Six days in. Fifteen days of grace: still open, with a warning. */
  assert.equal(accountStanding({ grant, now }).state, 'warning');
  /* The same account with a three-day window is frozen. */
  assert.equal(accountStanding({ grant, graceDays: 3, now }).state, 'frozen');
  /* And a nonsensical window falls back rather than locking anybody out. */
  assert.equal(accountStanding({ grant, graceDays: 0, now }).state, 'warning');
  assert.equal(accountStanding({ grant, graceDays: NaN, now }).state, 'warning');
});

test('standingFor passes the saved window in, and the module stays pure', () => {
  const access = read('supabase/functions/server/accountAccess.tsx');
  assert.match(access, /readSubscriptionSettings/);
  assert.match(access, /graceDays: \(settings as any\)\?\.billing\?\.grace_period_days/);
  /* accountStanding itself must not read a store — every branch of it has to
     be provable without one. */
  const standing = read('supabase/functions/server/accountStanding.ts');
  assert.ok(!/kv\.|getByPrefix|fetch\(/.test(standing), 'the pure module has grown a dependency');
});

test('the hot path does not pay for this on every request', async () => {
  /*
   * `standingFor` runs on every authenticated request and this number changes
   * about once a year, so the read is cached for a minute.
   */
  forgetCachedSubscriptionSettings();
  let reads = 0;
  const get = async (key: string) => {
    reads += 1;
    assert.equal(key, SUBSCRIPTION_SETTINGS_KEY);
    return { billing: { grace_period_days: 21 } };
  };
  const first = await readSubscriptionSettings(get, 1_000_000);
  const second = await readSubscriptionSettings(get, 1_000_000 + 30_000);
  assert.equal(first.billing.grace_period_days, 21);
  assert.equal(second.billing.grace_period_days, 21);
  assert.equal(reads, 1, 'the second request re-read the store');

  /* A minute later it asks again. */
  await readSubscriptionSettings(get, 1_000_000 + 61_000);
  assert.equal(reads, 2);
});

test('an unreadable record cannot change anybody policy', async () => {
  forgetCachedSubscriptionSettings();
  const settings = await readSubscriptionSettings(async () => { throw new Error('kv down'); });
  assert.equal(settings.billing.grace_period_days, GRACE_DAYS);
  forgetCachedSubscriptionSettings();
});
