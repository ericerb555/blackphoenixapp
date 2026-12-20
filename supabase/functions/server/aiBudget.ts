/**
 * A MONTHLY CEILING IN MONEY, not in calls.
 *
 * Eric, 2026-12-20: *"we have to have limits cost can not keep acumulationg"*,
 * and then: *"yes do the 50 a month cap"*.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE EXISTING LIMITS DID NOT COVER THIS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `aiSpend.ts` already caps each ACCOUNT per month — 300 model calls, 10
 * renders, 120 blueprint sheets, 40 photo estimates, 12 deck surveys — and
 * those are good backstops against one runaway loop. But they are counted in
 * CALLS, per account, and the bill is in MONEY, across all of them. Twenty
 * accounts each inside their own quota is twenty times the spend with nothing
 * saying so, and the only thing that would have told Eric is the invoice.
 *
 * The kill switch has always existed and has always worked. It was MANUAL:
 * somebody had to notice. This is the part that notices.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT DOES AT EACH THRESHOLD
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   under 80%    nothing. A limit that talks is a limit people mute.
 *   at 80%       one notice to the owner, once per month — `notifyStaff`
 *                dedupes on a key carrying the month, so a thousand calls
 *                after the threshold still send one email.
 *   at 100%      the GLOBAL kill switch engages, recording the budget as its
 *                reason, and every model call refuses from the next request.
 *                Eric releases it or raises the budget; nothing else in the
 *                platform is touched.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY STOPPING IS THE RIGHT DEFAULT, AND WHAT IT COSTS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Stopping breaks features. A customer mid-estimate gets a refusal, and that is
 * a real cost — so the figure is set where it will not be met in normal use:
 * $50 is five times the heaviest month this platform has ever had ($8.85 in
 * November, across 658 calls). Anything that reaches it is a loop or a surprise,
 * and both are worth stopping for. The alternative — carry on and tell somebody
 * — is how a $50 overshoot becomes a $500 one overnight.
 *
 * `ai_call_log` already records `cost_cents` per call, so this needs no new
 * accounting. An unpriced model leaves that column NULL, which sums as zero —
 * so a model with no published price is INVISIBLE to this cap, and that is
 * stated here because it is the one way the number can be wrong. Every model
 * this platform calls today is priced (`modelPricing.ts`).
 */

/** Cents. Deliberately a round figure a person can reason about. */
export const DEFAULT_MONTHLY_BUDGET_CENTS = 5000;

/** Where the owner's chosen figure lives. */
export const BUDGET_KEY = "ai_monthly_budget_cents";

/** The fraction at which the owner is told, before anything stops. */
export const WARN_AT = 0.8;

export type BudgetState = "ok" | "warn" | "stopped";

export interface BudgetVerdict {
  state: BudgetState;
  spentCents: number;
  budgetCents: number;
  /** 0-100, rounded to one place, for a progress line that reads honestly. */
  percent: number;
  remainingCents: number;
}

const cents = (v: unknown): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Where this month stands.
 *
 * A budget of zero or less means NO CAP — the same convention the tier limits
 * already use, where zero means unlimited, so somebody clearing the field gets
 * the behaviour the platform had before this existed rather than an immediate
 * stop. That is the safe direction for a field somebody might empty by accident:
 * an accidental blank must not take the business offline.
 */
export function budgetVerdict(spent: unknown, budget: unknown): BudgetVerdict {
  const spentCents = cents(spent);
  const budgetCents = cents(budget);

  if (budgetCents <= 0) {
    return { state: "ok", spentCents, budgetCents: 0, percent: 0, remainingCents: 0 };
  }

  const percent = Math.round((spentCents / budgetCents) * 1000) / 10;
  const remainingCents = Math.max(0, budgetCents - spentCents);

  /* At or above, not merely above: spending exactly the budget has spent it. */
  if (spentCents >= budgetCents) {
    return { state: "stopped", spentCents, budgetCents, percent, remainingCents: 0 };
  }
  if (spentCents >= Math.floor(budgetCents * WARN_AT)) {
    return { state: "warn", spentCents, budgetCents, percent, remainingCents };
  }
  return { state: "ok", spentCents, budgetCents, percent, remainingCents };
}

/**
 * The month a spend figure belongs to, in UTC.
 *
 * UTC rather than New Hampshire time, and that is a real choice: a budget that
 * resets at local midnight would reset twice a year, and an hour of double
 * spending on the day the clocks change is exactly the kind of thing nobody
 * would ever find. `ai_call_log.started_at` is stored in UTC, so the window and
 * the data agree by construction.
 */
export function budgetMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/** The dedupe key for the one warning per month. */
export function warnKey(month: string): string {
  return `ai-budget-warn:${month}`;
}

/** The reason recorded on the stop, so the dashboard says why it tripped. */
export function stopReason(v: BudgetVerdict, month: string): string {
  return `Monthly AI budget reached: $${(v.spentCents / 100).toFixed(2)} of `
    + `$${(v.budgetCents / 100).toFixed(2)} for ${month}. Released by raising the `
    + `budget or clearing the stop.`;
}
