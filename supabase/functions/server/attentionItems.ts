/**
 * What actually needs the owner, derived from records rather than announced.
 *
 * Eric, 2026-11-30: "how dont we have some kind of blinking light or update on
 * the unitfied dashboard to show admin and owner actions are needed?"
 *
 * WHY THERE WAS NOT ONE, AND WHY THE LAST ONE WAS REMOVED
 *
 * There was a badge. It was a literal typed into a component, and it was taken
 * out earlier the same day along with the demo alerts that rendered
 * identically to real ones — an owner with a quiet system did not see a quiet
 * system, they saw a $45,000 figure somebody had made up. `AdminAlertsPanel`
 * still carries the note.
 *
 * So the bar for putting a light back is that every item is COUNTABLE. Each one
 * here is a filter over records this server already holds, and each names the
 * thing to open. Nothing is estimated, nothing is seeded, and a quiet day shows
 * nothing at all.
 *
 * WHAT EARNED A PLACE
 *
 * Each of these cost Eric real money or real time on 2026-11-30, which is the
 * test for whether it deserves to interrupt him:
 *
 *   money taken and not recorded   a $17,000 deposit sat unrecorded for 31
 *                                  minutes, and $278 of subscriptions for
 *                                  weeks, because nothing ever looked again
 *   mail cannot send               five quote emails to Michael Saverse failed
 *                                  silently; the status existed but only
 *                                  inside the quote editor, so he learned of
 *                                  it days later
 *   a schedule that disagrees      his draws billed 762.29 more than the job
 *     with its own contract        was agreed at
 *   an intake with no quote        "the work request did not automativally
 *                                  generate a quote and i didnt get notified
 *                                  in my unified dash"
 *   a draft invoice never sent     raised, then forgotten
 *
 * WHAT IS DELIBERATELY NOT HERE: anything whose count would be a guess, and
 * anything that is merely information. A dashboard light is an interruption,
 * and an interruption that is sometimes nothing teaches people to ignore the
 * times it is something.
 *
 * Pure. The route does the reading; every rule is here and tested.
 */

/* Type only, so this file stays pure and importable by the tests without
   pulling in a Supabase client. The reconciliation is computed by the route
   and passed in, like every other input here. */
import type { ScheduleReconciliation } from './scheduledRegistry.ts';

export type Severity = 'urgent' | 'soon';

export interface AttentionItem {
  /** Stable id, so a screen can key and dismiss without matching on prose. */
  kind: string;
  severity: Severity;
  /** How many. Always a real count of real records. */
  count: number;
  /** One line, naming the thing and the number. */
  title: string;
  /** Why it matters, when that is not obvious from the title. */
  detail?: string;
  /** Where the action happens. A light with nowhere to go is a nag. */
  route?: string;
  /** Money involved, when there is any. */
  amount?: number;
}

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

const fmt = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const str = (v: unknown): string => String(v ?? '').trim();

/** Money that has actually arrived. Anything else is an intention. */
const ARRIVED = ['paid', 'completed', 'succeeded'];

/** A checkout opened and never resolved. `demo` is a decision, not a question. */
const UNRESOLVED = ['pending_confirmation', 'processing'];

export interface AttentionInput {
  payments?: any[];
  quotes?: any[];
  invoices?: any[];
  workRequests?: any[];
  /** From `/email-center/domain-status`. Absent means we could not ask. */
  mail?: { canSend?: boolean; domain?: string; summary?: string; action?: string } | null;
  /** The `portal_access:` records — who has a login and to which portal. */
  portalAccess?: any[];
  /**
   * The employee roster, FLATTENED by the caller.
   *
   * `hr_employees_<id>` stores an array per key, so a prefix read gives
   * arrays of arrays. Flattening is the route's job; a rule that had to know
   * the storage shape would be a rule that breaks when the storage changes.
   *
   * UNDEFINED MEANS WE COULD NOT READ IT, and that is not the same as an
   * empty roster. An empty roster means nobody has been added; a failed read
   * means we do not know, and treating the two alike would turn one timed-out
   * query into "everybody you employ is missing from the team". Same
   * convention as `mail` above: absent, so nothing is claimed.
   */
  employees?: any[];
  /**
   * The `time_employee:` records — where the pay rate payroll multiplies by
   * actually lives. Separate from `employees` above, which is the HR roster:
   * somebody can be on one and not the other, and it is the timesheet record
   * that decides what a shift is worth.
   */
  timesheets?: any[];
  /** The `estimate:` records — junk prices people asked us to confirm. */
  estimates?: any[];
  /**
   * Scheduled work, declared against what it reports having done.
   *
   * From `scheduledRegistry.reconcile()`, fed the jobs' OWN ledger rows.
   * Never anything derived from `cron.job_run_details`: that table records
   * the dispatch of an async `net.http_post` and not its outcome, so it
   * reported 541 consecutive successes for a job that had failed 541 times.
   * Passing it here would put a green light over a dead subsystem.
   *
   * Absent means we could not read the ledger, and nothing is claimed — the
   * `mail` convention above.
   */
  schedules?: ScheduleReconciliation | null;
  /** For the age calculations. Passed in so this stays pure and testable. */
  now?: Date;
}

/** Days between then and now, floored. Negative clamps to 0. */
function daysSince(iso: unknown, now: Date): number {
  const t = Date.parse(String(iso || ''));
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((now.getTime() - t) / 86400000));
}

/**
 * Everything needing an owner or administrator, worst first.
 *
 * Returns an empty list on a quiet day, and the caller renders nothing. That
 * is the property that makes the light worth looking at.
 */
export function attentionItems(input: AttentionInput): AttentionItem[] {
  const now = input.now instanceof Date ? input.now : new Date();
  const items: AttentionItem[] = [];

  /* ── money taken and not recorded ──────────────────────────────────────── */
  const stuck = (input.payments || []).filter((p: any) => {
    if (!p?.id) return false;
    return UNRESOLVED.includes(String(p.status || '').trim().toLowerCase());
  });
  if (stuck.length) {
    const total = money(stuck.reduce(
      (sum: number, p: any) => sum + money(p.chargedTotal ?? p.amount), 0,
    ));
    const oldest = stuck.reduce(
      (worst: number, p: any) => Math.max(worst, daysSince(p.createdAt, now)), 0,
    );
    items.push({
      kind: 'payments-unconfirmed',
      severity: 'urgent',
      count: stuck.length,
      title: `${stuck.length} payment${stuck.length === 1 ? '' : 's'} started and never confirmed — ${fmt(total)}`,
      detail: oldest >= 1
        ? `The oldest is ${oldest} day${oldest === 1 ? '' : 's'} old. The customer may have been charged with nothing recorded, which also means no receipt went out.`
        : 'The customer may have been charged with nothing recorded, which also means no receipt went out.',
      route: 'unified-dashboard',
      amount: total,
    });
  }

  /* ── mail cannot leave ─────────────────────────────────────────────────── */
  if (input.mail && input.mail.canSend === false) {
    items.push({
      kind: 'mail-cannot-send',
      severity: 'urgent',
      count: 1,
      title: 'Email is not sending',
      /*
       * The provider's own sentence, because it names the domain and the
       * record. Five quote emails failed silently on 2026-11-25 and the
       * reason — an unverified sending domain — was already available.
       */
      detail: [input.mail.summary, input.mail.action].filter(Boolean).join(' ')
        || `Mail from ${input.mail.domain || 'this domain'} is being refused. Quotes and receipts are failing silently.`,
      /* NOT 'email-center' — that is the SERVER route prefix, not a page.
         EnterpriseEmailManagement is where the sending domain is managed, and
         a light pointing at a 404 is worse than no light. Caught by
         dashboardPanelsAreOnScreen, which reads routes.tsx. */
      route: 'enterprise-email',
    });
  }

  /* ── scheduled work that has stopped doing the work ────────────────────── */
  /*
   * Eric, 2026-12-06, on finding the Exchange had been failing hourly for
   * weeks: "dont we have a ai assistant looking over this?"
   *
   * There was one for AI agents, and it did not help, for a reason worth
   * keeping in front of whoever reads this next: `agentRegistry.reconcile()`
   * worked perfectly and was only ever called from `phoenix-chat`, which last
   * ran on 19 November. A watcher nobody asks is a watcher nobody has. So the
   * schedule report lands HERE as well — the feed Eric actually looks at —
   * and being asked is the second path, not the only one.
   *
   * THE UNASKED PATH IS THE WHOLE POINT. 1,400 failures went unnoticed not
   * because they were undetectable but because nothing pushed.
   *
   * `undefined` means the reconciliation could not be read, and raises
   * nothing — same convention as `mail` above. Two of the health states raise
   * nothing either:
   *
   *   `unmonitored`  not converted to the ledger, so its silence is not
   *                  evidence of anything — see `DeclaredJob.writesLedger`
   *   `not-yet-due`  it reports, but its schedule has not come round since
   *                  the ledger started, so it is not late yet
   *
   * The second was measured the day this went live: the nightly jobs run at
   * 07:23 and noon, so for most of a day they had written nothing for the
   * ordinary reason, and raising them would have told Eric to check a deploy
   * that had plainly worked.
   */
  if (input.schedules) {
    const order: Record<string, number> = { failing: 0, silent: 1, 'never-run': 2 };
    const broken = input.schedules.jobs
      .filter((j) => j.health in order)
      .sort((a, b) => order[a.health] - order[b.health]);

    if (broken.length) {
      /* A job running and not succeeding, or not running at all, has already
         been wrong for its whole patience window by the time it lands here —
         that is what `staleAfterHours` is for. `never-run` alone is softer:
         the likeliest cause is that the server carrying its ledger write has
         not been deployed yet, which is a thing to check rather than an
         outage to chase. */
      const anyRunningBadly = broken.some((j) => j.health !== 'never-run');
      const worst = broken[0];
      const hours = (h: number | null) => (h === null ? null : Math.max(1, Math.round(h)));
      const since = hours(worst.hoursSinceSuccess);

      const why = worst.health === 'failing'
        ? `${worst.label} has failed ${worst.consecutiveFailures} time${worst.consecutiveFailures === 1 ? '' : 's'} in a row`
          + `${since === null ? ' and has never succeeded' : ` and has not succeeded in ${since} hour${since === 1 ? '' : 's'}`}.`
        : worst.health === 'silent'
          ? `${worst.label} has stopped running altogether — its schedule says ${worst.schedule}.`
          : `${worst.label} is set up to record what it does and never has. Check the server carrying it is deployed.`;

      const others = broken.length - 1;

      items.push({
        kind: 'scheduled-jobs-not-working',
        severity: anyRunningBadly ? 'urgent' : 'soon',
        count: broken.length,
        title: `${broken.length} scheduled job${broken.length === 1 ? ' is' : 's are'} not doing their work`,
        /*
         * Names the worst one specifically. "Some jobs are unhealthy" is the
         * kind of line that gets dismissed; a job name, a count of failures
         * and a number of hours is something a person can act on without
         * opening anything first.
         *
         * AND IT SAYS pg_cron IS LYING, because that is where anybody would
         * go to check and it reports every one of these as succeeding — the
         * commands are async `net.http_post` calls, so it only ever records
         * the dispatch. Somebody checking there and finding green would
         * reasonably conclude this light was broken.
         */
        detail: `${why}${others > 0 ? ` ${others} other${others === 1 ? '' : 's'} too.` : ''}`
          + ' Scheduled-run history says so; pg_cron reports all of these as successful and is wrong.',
        /*
         * NO ROUTE YET, deliberately. There is no screen that shows scheduled
         * work — this feed is the first place it has ever appeared — and this
         * file's own rule is that a light with nowhere to go is a nag. A link
         * to a page that does not mention schedules would be worse than the
         * detail line above, which at least names the job. The route belongs
         * in the same change as the panel.
         */
      });
    }
  }

  /* ── a schedule that disagrees with its own contract ───────────────────── */
  const drifted = (input.quotes || []).filter((q: any) => {
    const schedule = Array.isArray(q?.paymentSchedule) ? q.paymentSchedule : [];
    if (!schedule.length) return false;
    /*
     * Against the AGREED figure where there is one — that is what the customer
     * owes, and what `contractTotalOf` measures. A quote still being priced is
     * not drifting, it is being written.
     */
    const contract = money(q.agreedTotal) || money(q.totalCost ?? q.total);
    if (!(contract > 0)) return false;
    const drawn = money(schedule.reduce((sum: number, d: any) => sum + money(d?.amount), 0));
    return Math.abs(drawn - contract) >= 0.01;
  });
  if (drifted.length) {
    items.push({
      kind: 'schedule-does-not-foot',
      severity: 'urgent',
      count: drifted.length,
      title: `${drifted.length} quote${drifted.length === 1 ? '' : 's'} whose payments do not add up to the contract`,
      detail: 'The draws bill a different figure from the one agreed, so an invoice raised from them would be wrong.',
      route: 'unified-project-pipeline',
    });
  }

  /* ── work came in and was never quoted ─────────────────────────────────── */
  const quotedWrIds = new Set(
    (input.quotes || [])
      .map((q: any) => String(q?.workRequestId || q?.work_request_id || '').trim())
      .filter(Boolean),
  );
  const unquoted = (input.workRequests || []).filter((wr: any) => {
    if (!wr?.id) return false;
    const status = String(wr.status || '').trim().toLowerCase();
    /* A request somebody declined or finished is not waiting for a quote. */
    if (['cancelled', 'canceled', 'declined', 'rejected', 'complete', 'completed'].includes(status)) return false;

    /*
     * LINKED IN EITHER DIRECTION, and a test caught why that matters.
     *
     * Matching only `quote.workRequestId` means a quote that never recorded it
     * leaves its request looking unquoted for ever — a permanent false alarm,
     * which is precisely how a light stops being read. The pipeline item
     * usually knows its own quote, so ask it too.
     */
    if (quotedWrIds.has(String(wr.id))) return false;
    const ownQuote = String(wr.quoteId || wr.quote_id || wr.quote?.id || '').trim();
    return !ownQuote;
  });
  if (unquoted.length) {
    const oldest = unquoted.reduce(
      (worst: number, wr: any) => Math.max(worst, daysSince(wr.created_at ?? wr.createdAt, now)), 0,
    );
    items.push({
      kind: 'work-requests-unquoted',
      severity: oldest >= 2 ? 'urgent' : 'soon',
      count: unquoted.length,
      title: `${unquoted.length} work request${unquoted.length === 1 ? '' : 's'} with no quote`,
      detail: oldest >= 1
        ? `The oldest came in ${oldest} day${oldest === 1 ? '' : 's'} ago.`
        : 'Came in today.',
      route: 'unified-project-pipeline',
    });
  }

  /* ── an invoice raised and never sent ──────────────────────────────────── */
  const staleDrafts = (input.invoices || []).filter((i: any) => {
    if (!i?.id) return false;
    if (String(i.status || '').trim().toLowerCase() !== 'draft') return false;
    /* A day's grace: an invoice raised this morning is work in progress. */
    return daysSince(i.createdAt ?? i.created_at, now) >= 1;
  });
  if (staleDrafts.length) {
    const total = money(staleDrafts.reduce(
      (sum: number, i: any) => sum + money(i.total_amount ?? i.total), 0,
    ));
    items.push({
      kind: 'invoices-draft',
      severity: 'soon',
      count: staleDrafts.length,
      title: `${staleDrafts.length} invoice${staleDrafts.length === 1 ? '' : 's'} raised and not sent — ${fmt(total)}`,
      detail: 'Nobody has been asked to pay these yet.',
      route: 'invoices',
      amount: total,
    });
  }

  /* ── somebody accepted an invite and is on no roster ───────────────────── */
  /**
   * Eric, 2026-12-01: "codey was sent a invite to employee and he signed in so
   * why did i get notified and his name on my employee list."
   *
   * Because accepting an employee invite grants a login, a feature grant and a
   * CRM contact, and puts nobody on the employee roster. Measured the same
   * day: `portal_access:codey.parsons@yahoo.com:employee` active since
   * 19:56Z, `hr_employees_…` containing one person who is not him. He could
   * sign in and could not be scheduled, assigned, clocked in or paid.
   *
   * THREE CONDITIONS, AND EACH ONE IS KEEPING SOMEBODY OFF THIS LIST.
   *
   *   an owner invite      `OWNER-INVITE-…`. Eric's own eleven accounts are
   *                        `OWNER-SELF-…`, so this is what stops the panel
   *                        telling him to add himself to his own roster — a
   *                        false alarm on the first day would have been the
   *                        end of anybody trusting it.
   *   actually accepted    status `active`. Dylan Erb and Joshua Parson were
   *                        invited to the same portal and are still
   *                        `onboarding`/`profile_required` — they have not
   *                        turned up yet, and chasing them is a different
   *                        thing from finishing somebody who has.
   *   employee portal      a customer or vendor has no roster to be missing
   *                        from. Sherry Ducharme accepted a customer invite
   *                        and needs nothing doing.
   *
   * On production as this was written the rule matches exactly one person,
   * which is the right shape for a new light: it says something true today.
   */
  /*
   * No roster read, no claim. See the note on `employees` — a read that
   * failed must not be reported as an empty team.
   */
  const roster = Array.isArray(input.employees) ? input.employees.filter(Boolean) : null;
  const onRoster = (access: any): boolean => {
    const email = str(access?.email).toLowerCase();
    const name = str(access?.applicantName).toLowerCase();
    /* The local part, because a roster row written by hand may carry a
       username where an email belongs — Eric's own row is `ericerb555` with
       an empty email field, and matching it is what keeps him off the list
       even if his access record ever changes shape. */
    const handle = email.split('@')[0] || '';
    return (roster || []).some((e: any) => {
      const theirEmail = str(e?.email).toLowerCase();
      if (theirEmail && email && theirEmail === email) return true;
      const full = `${str(e?.firstName)} ${str(e?.lastName)}`.trim().toLowerCase();
      if (full && name && full === name) return true;
      const first = str(e?.firstName).toLowerCase();
      return Boolean(first) && Boolean(handle) && first === handle;
    });
  };

  const unrostered = (roster === null ? [] : (input.portalAccess || [])).filter((a: any) => {
    if (!a) return false;
    if (str(a.portalType).toLowerCase() !== 'employee') return false;
    if (str(a.status).toLowerCase() !== 'active') return false;
    if (!/^OWNER-INVITE-/i.test(str(a.applicationId))) return false;
    return !onRoster(a);
  });
  if (unrostered.length) {
    const names = unrostered
      .map((a: any) => str(a.applicantName) || str(a.email))
      .filter(Boolean);
    items.push({
      kind: 'staff-accepted-not-on-roster',
      /*
       * `soon`, not `urgent`, and the distinction is the one that keeps the
       * light meaningful: nobody is losing money this minute. But it does not
       * resolve itself, which is why it is here at all rather than in a list
       * of things that happened.
       */
      severity: 'soon',
      count: unrostered.length,
      title: unrostered.length === 1
        ? `${names[0] || 'Someone'} accepted their invite and is not on the team`
        : `${unrostered.length} people accepted an invite and are not on the team`,
      detail: 'They can sign in, but cannot be scheduled, assigned to a job, clocked in or paid.',
      /* NOT 'team' — there is no such route. HREmployeeHub owns hr_employees
         and carries the Add Employee button, which is the actual next step. */
      route: 'hr-employee-hub',
    });
  }

  /* ── somebody is working at a rate of nothing ──────────────────────────── */
  /**
   * Eric, 2026-12-02: "fix the pay rate thing put him at 30 an hour."
   *
   * Codey Parsons accepted his invite, got a timesheet record on sight, and
   * that record carried `payRate: null`. Payroll is
   * `grossPay = totalHours * (emp.payRate || 0)`, so he could have clocked a
   * full week and been owed nothing — and the only sign of it was one log
   * line at first punch, `"pay rate not set"`, in a log nobody reads.
   *
   * FLAGGED ONLY WHEN THERE IS EVIDENCE OF WORK: clocked in now, hours on the
   * week, or a punch on the record. A brand-new timesheet with no rate and no
   * hours is not yet a problem, and a light that fires the moment somebody is
   * created is a light that gets ignored by the time it matters. The first
   * punch is the earliest honest moment.
   *
   * Urgent, because unlike the other items here it is getting worse while
   * nobody looks: every hour worked at an unknown rate is an hour that has to
   * be reconstructed later from somebody's memory.
   */
  const unpaid = (input.timesheets || []).filter((e: any) => {
    if (!e || !str(e.id)) return false;
    /* A real rate is a number above zero. Null, absent, 0 and '' all mean
       nobody has set one — "absent is not zero" in the direction that costs
       somebody their wages. */
    if (money(e.payRate) > 0) return false;
    const working = str(e.status).toLowerCase() === 'clocked-in'
      || money(e.hoursWeek) > 0
      || money(e.hoursToday) > 0
      || Boolean(str(e.lastPunch));
    return working;
  });
  if (unpaid.length) {
    const names = unpaid.map((e: any) => str(e.name) || str(e.email)).filter(Boolean);
    items.push({
      kind: 'employee-no-pay-rate',
      severity: 'urgent',
      count: unpaid.length,
      title: unpaid.length === 1
        ? `${names[0] || 'Someone'} is clocking time with no pay rate set`
        : `${unpaid.length} people are clocking time with no pay rate set`,
      detail: 'Their hours are worth $0.00 until a rate is set, so payroll and job costing are both wrong.',
      route: 'hr-employee-hub',
    });
  }

  /* ── a junk estimate asking to be confirmed ────────────────────────────── */
  /**
   * Eric, 2026-12-02, looking at the junk activity: "why am i not getting the
   * requests?"
   *
   * Because asking for confirmation wrote an `admin_alerts` line and sent an
   * email, and nothing else. `workRequestId` was null on all eight estimates
   * in production — the field existed and nothing filled it — so four requests
   * had sat unread since 14 November with no job behind them and no screen
   * that would raise them again.
   *
   * `/estimates/:id/ask-us-to-confirm` and `/confirm-anonymous` now open a job
   * (`estimateToRequest.ts`), which is what makes this rule self-clearing: the
   * moment one converts it gains a `workRequestId` and drops off here, and the
   * work request takes over through `work-requests-unquoted` above. Anything
   * still listed here is a request that produced no job — almost always
   * because the person left no way to reach them.
   *
   * URGENT once it is a day old. Somebody asked us for a price and nobody
   * answered; unlike a draft invoice, the cost of ignoring it is a customer
   * who goes elsewhere and never says why.
   */
  const unanswered = (input.estimates || []).filter((e: any) => {
    if (!e || !str(e.id)) return false;
    if (str(e.status) !== 'confirmation-requested') return false;
    /* Converted ones are the work request's problem now, not this rule's. */
    return !str(e.workRequestId);
  });
  if (unanswered.length) {
    const oldest = unanswered.reduce(
      (worst: number, e: any) => Math.max(worst, daysSince(e.confirmationRequestedAt ?? e.createdAt, now)), 0,
    );
    items.push({
      kind: 'estimates-awaiting-confirmation',
      severity: oldest >= 1 ? 'urgent' : 'soon',
      count: unanswered.length,
      title: `${unanswered.length} junk estimate${unanswered.length === 1 ? '' : 's'} asked us to confirm a price`,
      detail: oldest >= 1
        ? `The oldest has waited ${oldest} day${oldest === 1 ? '' : 's'}. No job was opened for ${unanswered.length === 1 ? 'it' : 'these'} — usually because no phone or email was left.`
        : 'Came in today. No job was opened, so nothing else will raise it.',
      /*
       * NOT 'junk-pricer'. Eric: "when i click it it brings me to the pricer
       * it self? it should bring me to veiw the requests?" The pricer is the
       * tool for MAKING a price; the requests are listed by
       * JunkPricerActivityPanel, in the owner dashboard's Junk & Demo Rates
       * tab. The query string is honoured as of this change — before it, no
       * link could open that tab at all.
       */
      route: 'admin-dashboard?tab=trash-rates',
    });
  }

  /* Urgent first, then the bigger count — a tie on severity is broken by how
     much is waiting rather than by the order the checks happen to run in. */
  const rank = (s: Severity) => (s === 'urgent' ? 0 : 1);
  return items.sort((a, b) => rank(a.severity) - rank(b.severity) || b.count - a.count);
}

/** Does anything need them right now? */
export function needsAttention(items: AttentionItem[]): boolean {
  return items.length > 0;
}

/** Is any of it the kind that should actually blink? */
export function hasUrgent(items: AttentionItem[]): boolean {
  return items.some((i) => i.severity === 'urgent');
}
