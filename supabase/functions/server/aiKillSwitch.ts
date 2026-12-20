/**
 * Stopping the AI, and knowing whether it is stopped.
 *
 * WHY THIS IS SEPARATE FROM `aiLedger.ts`
 *
 * The ledger's contract is that it only observes: every write is best-effort,
 * every failure is swallowed, and nothing is ever permitted or refused on the
 * strength of a ledger write succeeding. That is the right contract for a
 * logger and exactly the wrong one for a safety control, so the stop lives in
 * its own file with the opposite disposition — this one is allowed to refuse.
 *
 * The two are used together at each call site: check the stop, then open the
 * ledger row. Keeping them apart means nobody can accidentally weaken the
 * stop while making the logging more forgiving.
 *
 * WHAT IT GOVERNS
 *
 * `global` stops every model call on the platform. Any other scope is an
 * agent name and stops just that one — which is what the dashboard's pause
 * button should have been doing instead of flipping a boolean in React state
 * and reporting success.
 *
 * It does NOT govern anything else. The stop is about model spend and
 * autonomous output; it does not log anybody out, pause the schedulers, or
 * touch the store. Those have their own switches, and a control that claims
 * a wider blast radius than it has is its own kind of lie.
 */
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import {
  GLOBAL_SCOPE, AiStopped, pickStop, sortStops, onReadFailure, CACHE_MS,
  type StopState,
} from "./aiKillSwitchRules.ts";

/**
 * Re-exported so callers import the stop from one place, while the rules
 * themselves stay in a module `node --test` can load.
 */
import {
  budgetVerdict, budgetMonth, warnKey, stopReason, BUDGET_KEY,
  DEFAULT_MONTHLY_BUDGET_CENTS, type BudgetVerdict,
} from "./aiBudget.ts";
import * as kv from "./kv_store.tsx";

export { GLOBAL_SCOPE, AiStopped, CACHE_MS, type StopState };

let cachedClient: any = null;
function admin() {
  if (!cachedClient) {
    cachedClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );
  }
  return cachedClient;
}


interface Snapshot {
  at: number;
  /** Scope -> live stop. Empty map means nothing is engaged. */
  live: Map<string, StopState>;
}

let snapshot: Snapshot | null = null;

/**
 * Read the live stops, through a short cache.
 *
 * THE FAILURE MODE, WHICH IS THE WHOLE DESIGN
 *
 * Neither "fail open" nor "fail closed" is right on its own here.
 *
 * Fail closed — refuse everything when the table cannot be read — turns a
 * transient database blip into a total AI outage, including for the person
 * trying to diagnose it.
 *
 * Fail open — allow everything when the table cannot be read — means the stop
 * silently stops working exactly when things are going wrong, which is the
 * failure `SECURITY.md` describes as the worst kind: "a control that stops
 * enforcing is invisible until somebody else finds it."
 *
 * So it fails to THE LAST THING IT KNEW. If the switch was engaged when we
 * last looked, it stays engaged through the outage — a stop never silently
 * releases itself. If it was clear, it stays clear. Only on a cold start with
 * no successful read ever does it allow, because the alternative is a
 * platform that bricks its own AI on the first transient error after a
 * deploy. Every one of those paths logs loudly.
 */
async function liveStops(): Promise<Map<string, StopState>> {
  const now = Date.now();
  if (snapshot && now - snapshot.at < CACHE_MS) return snapshot.live;

  try {
    const { data, error } = await admin()
      .from('ai_kill_switch')
      .select('scope,engaged_at,engaged_by,reason')
      .is('released_at', null);
    if (error) throw new Error(error.message);

    const live = new Map<string, StopState>();
    for (const row of data || []) {
      live.set(String(row.scope), {
        scope: String(row.scope),
        engagedAt: row.engaged_at,
        engagedBy: row.engaged_by,
        reason: row.reason ?? null,
      });
    }
    snapshot = { at: now, live };
    return live;
  } catch (e: any) {
    const action = onReadFailure(snapshot ? snapshot.live : null);
    if (!action.allow) {
      console.error(
        `[aiKillSwitch] could not read the switch (${e?.message || e}); `
        + `holding the last known state from ${new Date(snapshot!.at).toISOString()} `
        + `(${action.held} stop(s) engaged)`,
      );
      return snapshot!.live;
    }
    console.error(
      `[aiKillSwitch] could not read the switch and have never read it successfully `
      + `(${e?.message || e}); ALLOWING calls. If a stop is engaged it is NOT being enforced.`,
    );
    return new Map();
  }
}

/** The live stop that applies to this agent, or null. Global wins. */
export async function stopFor(agent?: string): Promise<StopState | null> {
  return pickStop(await liveStops(), agent);
}

/**
 * Refuse to proceed if a stop applies. Call this before the model call.
 *
 * Throws rather than returning a verdict, so a caller cannot forget to check
 * the result. A forgotten `if` is the way a safety control quietly stops
 * covering a route; an unhandled throw is loud and is caught by the handler's
 * existing error path.
 */
/**
 * WHAT THIS MONTH HAS COST, cached for a minute.
 *
 * Read from `ai_call_log`, which already records `cost_cents` per call, so the
 * cap needs no accounting of its own — one aggregate rather than a second
 * ledger that could disagree with the first.
 *
 * CACHED, and the window is the overshoot. A sixty-second cache means a runaway
 * loop can spend for up to a minute past the budget before it is seen. At the
 * dearest call this platform has ever made ($0.35) that is bounded by what one
 * isolate can fire in a minute, and it is the price of not running an aggregate
 * query before every single model call. Sixty seconds rather than the stop
 * cache's fifteen because money moves more slowly than somebody pressing a
 * button and expecting it to work.
 */
let spendSnapshot: { at: number; month: string; cents: number } | null = null;
const SPEND_CACHE_MS = 60_000;

async function monthSpendCents(month: string): Promise<number> {
  const fresh = spendSnapshot
    && spendSnapshot.month === month
    && Date.now() - spendSnapshot.at < SPEND_CACHE_MS;
  if (fresh) return spendSnapshot!.cents;

  try {
    const { data, error } = await admin()
      .from('ai_call_log')
      .select('cost_cents')
      .gte('started_at', `${month}-01T00:00:00Z`);
    if (error) throw new Error(error.message);
    const cents = (data || []).reduce(
      (sum: number, row: any) => sum + (Number(row?.cost_cents) || 0), 0,
    );
    spendSnapshot = { at: Date.now(), month, cents: Math.round(cents) };
    return spendSnapshot.cents;
  } catch (err: any) {
    /*
     * A LEDGER THAT CANNOT BE READ DOES NOT STOP THE BUSINESS.
     *
     * The alternative — fail closed — would mean one bad query takes every AI
     * feature offline, which is a worse outcome than a minute of uncapped
     * spend against a budget nobody has ever reached. It is logged loudly, and
     * the cached figure is reused if there is one.
     */
    console.error(`[aiBudget] could not read this month's spend: ${err?.message || err}`);
    return spendSnapshot?.month === month ? spendSnapshot.cents : 0;
  }
}

/** The owner's figure, or the default. Zero means no cap — see `aiBudget.ts`. */
async function budgetCents(): Promise<number> {
  try {
    const saved = await kv.get(BUDGET_KEY);
    const n = Number((saved as any)?.cents ?? saved);
    if (Number.isFinite(n) && n >= 0) return Math.round(n);
  } catch { /* fall through to the default */ }
  return DEFAULT_MONTHLY_BUDGET_CENTS;
}

/** Where the month stands, for the gate and for the dashboard. */
export async function currentBudget(): Promise<BudgetVerdict & { month: string }> {
  const month = budgetMonth();
  const [spent, budget] = await Promise.all([monthSpendCents(month), budgetCents()]);
  return { ...budgetVerdict(spent, budget), month };
}

/**
 * Refuse to proceed if a stop applies. Call this before the model call.
 *
 * Throws rather than returning a verdict, so a caller cannot forget to check
 * the result. A forgotten `if` is the way a safety control quietly stops
 * covering a route; an unhandled throw is loud and is caught by the handler's
 * existing error path.
 *
 * THE BUDGET IS CHECKED HERE, which is the whole reason it works: this is the
 * one door every model call already goes through, so nothing has to be taught
 * about the cap and nothing can be forgotten. Eric, 2026-12-20: "we have to
 * have limits cost can not keep acumulationg".
 */
export async function assertAiAllowed(agent?: string): Promise<void> {
  const stop = await stopFor(agent);
  if (stop) throw new AiStopped(stop);

  const verdict = await currentBudget();

  if (verdict.state === 'stopped') {
    /*
     * Engage the EXISTING global stop rather than throwing a bespoke error.
     *
     * Two reasons. The dashboard, the agent list and the release route all
     * already understand a stop, so the cap needs no screen of its own. And it
     * persists: the next isolate, and the next request a minute later, see the
     * same stop instead of each one re-discovering the overspend.
     */
    await engageStop('global', 'ai-budget', stopReason(verdict, verdict.month));
    const engaged = await stopFor(agent);
    throw new AiStopped(engaged ?? {
      scope: 'global',
      engagedBy: 'ai-budget',
      reason: stopReason(verdict, verdict.month),
      engagedAt: new Date().toISOString(),
    } as StopState);
  }

  if (verdict.state === 'warn') {
    /*
     * Told once, and never in the way of the work: the notice is fired off
     * without being awaited and its failure is swallowed, because a mail
     * problem must not refuse a model call that is inside budget.
     * `notifyStaff` dedupes on the key, so the thousandth call this month
     * still sends one email.
     */
    void (async () => {
      try {
        const { notifyStaff } = await import('./staff-notifications.tsx');
        await notifyStaff('payment', {
          subject: `AI spend is at ${verdict.percent}% of the monthly budget`,
          heading: 'AI spend is approaching the monthly cap',
          note: 'Raise the budget in settings if this is expected work.',
          smsRows: ['Spent this month'],
          rows: [
            ['Spent this month', `$${(verdict.spentCents / 100).toFixed(2)}`],
            ['Budget', `$${(verdict.budgetCents / 100).toFixed(2)}`],
            ['Left', `$${(verdict.remainingCents / 100).toFixed(2)}`],
            ['What happens at 100%', 'AI work stops until the budget is raised or the stop is cleared.'],
          ],
          dedupeKey: warnKey(verdict.month),
        });
      } catch (err: any) {
        console.error(`[aiBudget] could not send the 80% notice: ${err?.message || err}`);
      }
    })();
  }
}

/** Everything currently engaged, for the dashboard. */
export async function allStops(): Promise<StopState[]> {
  return sortStops([...(await liveStops()).values()]);
}

/**
 * Drop the cache, so a change takes effect on the very next call.
 *
 * Called by the engage and release routes. Without it, pressing stop would
 * appear to do nothing for up to fifteen seconds in the UI that just pressed
 * it — which is how somebody presses it four more times, or decides it is
 * broken and does something worse.
 *
 * This only clears the cache in THIS isolate. Supabase may be running several,
 * so another one can still be up to `CACHE_MS` behind. That is the same
 * fifteen-second bound as above and is stated in the UI.
 */
export function forgetCachedStops(): void {
  snapshot = null;
}

export async function engageStop(
  scope: string, engagedBy: string, reason?: string,
): Promise<{ ok: boolean; already?: boolean; error?: string }> {
  try {
    const { error } = await admin().from('ai_kill_switch').insert({
      scope, engaged_by: engagedBy, reason: reason || null,
    });
    if (error) {
      // The partial unique index refuses a second live row for a scope.
      // Already stopped is the outcome the caller wanted, not a failure.
      if (String(error.code) === '23505') { forgetCachedStops(); return { ok: true, already: true }; }
      return { ok: false, error: error.message };
    }
    forgetCachedStops();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export async function releaseStop(
  scope: string, releasedBy: string,
): Promise<{ ok: boolean; wasEngaged: boolean; error?: string }> {
  try {
    const { data, error } = await admin()
      .from('ai_kill_switch')
      .update({ released_at: new Date().toISOString(), released_by: releasedBy })
      .eq('scope', scope)
      .is('released_at', null)
      .select('id');
    if (error) return { ok: false, wasEngaged: false, error: error.message };
    forgetCachedStops();
    return { ok: true, wasEngaged: (data || []).length > 0 };
  } catch (e: any) {
    return { ok: false, wasEngaged: false, error: e?.message || String(e) };
  }
}
