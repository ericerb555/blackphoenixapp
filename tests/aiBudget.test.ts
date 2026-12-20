/**
 * THE MONTHLY MONEY CAP.
 *
 * Eric, 2026-12-20: *"we have to have limits cost can not keep acumulationg"*,
 * then *"yes do the 50 a month cap"*.
 *
 * The limits that already existed cap each ACCOUNT in CALLS — 300 model calls,
 * 10 renders, 120 blueprint sheets, 40 photo estimates. Good backstops against
 * one runaway loop, and no help at all with the bill: twenty accounts each
 * inside their own quota is twenty times the spend, and the only thing that
 * would have said so is the invoice. The kill switch has always worked and was
 * always manual. This is the part that notices.
 *
 * Measured before setting the figure: $8.85 in November across 658 calls,
 * $1.05 in December, dearest single call $0.35. $50 is five times the heaviest
 * month this platform has ever had, so anything that reaches it is a loop or a
 * surprise.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  budgetVerdict, budgetMonth, warnKey, stopReason,
  DEFAULT_MONTHLY_BUDGET_CENTS, WARN_AT, BUDGET_KEY,
} from '../supabase/functions/server/aiBudget.ts';

const root = join(import.meta.dirname, '..');
const gate = readFileSync(join(root, 'supabase/functions/server/aiKillSwitch.ts'), 'utf8')
  .split('\r\n').join('\n');

/* ── the figure ──────────────────────────────────────────────────────────── */

test('the cap is $50 a month', () => {
  assert.equal(DEFAULT_MONTHLY_BUDGET_CENTS, 5000);
  assert.equal(WARN_AT, 0.8);
  assert.equal(BUDGET_KEY, 'ai_monthly_budget_cents');
});

/* ── the three states ────────────────────────────────────────────────────── */

test('ordinary spending says nothing', () => {
  /* A limit that talks is a limit people mute. November's whole month — $8.85 —
     is 17% of the cap and must be silent. */
  const v = budgetVerdict(885, 5000);
  assert.equal(v.state, 'ok');
  assert.equal(v.percent, 17.7);
  assert.equal(v.remainingCents, 4115);
});

test('80% warns, and only warns', () => {
  assert.equal(budgetVerdict(3999, 5000).state, 'ok');
  assert.equal(budgetVerdict(4000, 5000).state, 'warn');
  assert.equal(budgetVerdict(4999, 5000).state, 'warn');
});

test('spending the budget exactly has spent it', () => {
  /* At or above, not merely above. */
  assert.equal(budgetVerdict(5000, 5000).state, 'stopped');
  assert.equal(budgetVerdict(5001, 5000).state, 'stopped');
  assert.equal(budgetVerdict(50000, 5000).remainingCents, 0, 'never a negative remainder');
});

test('an emptied budget is NO CAP, not an instant stop', () => {
  /*
   * The same convention the tier limits use, and the safe direction for a field
   * somebody might clear by accident: a blank must not take the business
   * offline. It restores the behaviour the platform had before this existed.
   */
  for (const budget of [0, null, undefined, '', -1, 'nonsense']) {
    const v = budgetVerdict(999999, budget as any);
    assert.equal(v.state, 'ok', String(budget));
    assert.equal(v.budgetCents, 0, String(budget));
  }
});

test('rubbish spend is zero, not NaN', () => {
  /* `cost_cents` is NULL for a model with no published price, which sums as
     zero — stated in the module, because it is the one way this can be wrong. */
  assert.equal(budgetVerdict(null, 5000).spentCents, 0);
  assert.equal(budgetVerdict(undefined, 5000).state, 'ok');
  assert.equal(budgetVerdict('nonsense', 5000).spentCents, 0);
});

/* ── the month ───────────────────────────────────────────────────────────── */

test('the month is UTC, so it resets once a year-round', () => {
  /*
   * A budget on local time would reset twice a year, and an hour of double
   * spending on the day the clocks change is exactly what nobody would find.
   * `ai_call_log.started_at` is UTC, so the window and the data agree.
   */
  assert.equal(budgetMonth(new Date('2026-12-20T23:30:00Z')), '2026-12');
  assert.equal(budgetMonth(new Date('2027-01-01T00:00:01Z')), '2027-01');
  assert.equal(warnKey('2026-12'), 'ai-budget-warn:2026-12');
});

test('the stop says what tripped it and how to clear it', () => {
  const reason = stopReason(budgetVerdict(5000, 5000), '2026-12');
  assert.match(reason, /\$50\.00 of \$50\.00 for 2026-12/);
  assert.match(reason, /raising the budget or clearing the stop/);
});

/* ── where it is enforced ────────────────────────────────────────────────── */

test('the cap is checked at the one door every model call goes through', () => {
  /* `assertAiAllowed` is called before every request by `recordedAnthropic` and
     `recordedOpenAIFetch`, so nothing has to be taught about the cap and
     nothing can forget it. */
  const fn = gate.slice(gate.indexOf('export async function assertAiAllowed'));
  assert.match(fn, /const verdict = await currentBudget\(\);/);
  assert.match(fn, /if \(verdict\.state === 'stopped'\)/);
  assert.match(fn, /await engageStop\('global', 'ai-budget', stopReason\(verdict, verdict\.month\)\)/);
});

test('reaching the cap engages the EXISTING stop rather than a new mechanism', () => {
  /* The dashboard, the agent list and the release route all already understand
     a stop, and it persists across isolates — so the next request a minute
     later sees the same stop instead of re-discovering the overspend. */
  assert.match(gate, /engageStop\('global', 'ai-budget'/);
  assert.ok(!/class BudgetExceeded|new BudgetError/.test(gate), 'a second error type was invented');
});

test('a ledger that cannot be read does not take the business offline', () => {
  /*
   * Fail OPEN here, deliberately: one bad query taking every AI feature down is
   * worse than a minute of uncapped spend against a budget nobody has reached.
   * Logged loudly, and the last good figure is reused.
   */
  const fn = gate.slice(gate.indexOf('async function monthSpendCents'), gate.indexOf('async function budgetCents'));
  assert.match(fn, /console\.error\(`\[aiBudget\] could not read/);
  assert.match(fn, /return spendSnapshot\?\.month === month \? spendSnapshot\.cents : 0;/);
  /* The `throw` inside the try is how a Supabase error reaches the catch —
     what matters is that the CATCH returns a figure instead of rethrowing. */
  const caught = fn.slice(fn.indexOf('catch (err: any)'));
  assert.ok(!/throw/.test(caught), 'the spend read rethrows into the gate');
});

test('the warning is fired off, not awaited in the way of the work', () => {
  /* A mail problem must not refuse a model call that is inside budget. */
  const fn = gate.slice(gate.indexOf("if (verdict.state === 'warn')"));
  assert.match(fn, /void \(async \(\) => \{/);
  assert.match(fn, /dedupeKey: warnKey\(verdict\.month\)/);
});

test('the spend read is cached, and the window is stated', () => {
  /* The cache window IS the overshoot, so it is named rather than hidden. */
  assert.match(gate, /const SPEND_CACHE_MS = 60_000;/);
  assert.match(gate, /CACHED, and the window is the overshoot/);
});
