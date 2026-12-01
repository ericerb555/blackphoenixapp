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
      route: 'email-center',
    });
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
