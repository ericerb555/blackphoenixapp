/**
 * One job's quoted figures against what it is actually doing, computed where
 * a test can reach it.
 *
 * WHY THIS IS NOT IN THE ROUTE
 *
 * The same reason `quoteMargins.ts`, `jobOutcome.ts` and `appointmentPatch.ts`
 * are not: the route lives in `index.tsx`, a Deno module holding the whole
 * server, and the test suite is node. Arithmetic in there can only be asserted
 * against its own source text. Every time that has been true in this codebase
 * the untestable arithmetic is where the fault was found — 40% overhead on
 * every repriced quote, a contract six thousand dollars over its own quote, a
 * completion report calling every job 100% profitable.
 *
 * This decides money, so it is a function with tests.
 *
 * THE THREE NUMBERS, WHICH ARE NOT THE SAME NUMBER
 *
 *   wage   what the person is paid                $30
 *   cost   what that hour costs the company       $39.00 at 30% burden
 *   bill   what the customer is charged for it    $65
 *
 * An owner who reads only the first concludes the job made money. All three
 * are returned per person so the gap is readable rather than inferred.
 *
 * UNKNOWN IS NOT ZERO. The rule `jobOutcome.ts` is built on, kept here
 * deliberately: an employee with no bill rate is counted into `hoursUnpriced`
 * and never billed at zero, because zero reads as "we charged nothing" when it
 * means "nobody said". Eric's own account has no bill rate, so this is the
 * live case, not a hypothetical.
 */

/** Only what this module needs from an employee. */
export interface TrackerEmployee {
  id?: unknown;
  name?: unknown;
  /** Already an HOURLY wage — salary conversion belongs to `employeeRates`. */
  wage: number | null;
  billRate: number | null;
}

export interface PersonOnJob {
  employeeId: string;
  name: string;
  hours: number;
  wage: number | null;
  costRate: number | null;
  billRate: number | null;
  cost: number | null;
  bill: number | null;
}

export interface TrackedJob {
  hours: number;
  labourCost: number;
  labourBill: number;
  hoursUnpriced: number;
  hoursUncosted: number;
  people: PersonOnJob[];
  hoursVariance: number | null;
  gaps: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Hours allocated to one job, per person.
 *
 * An entry still flagged for review is skipped — the same rule `labourOnJob`
 * applies. It carries a placeholder finish time, so counting it would put a
 * guess into a cost, and a tracker that disagrees with the outcome report
 * about the same job is worse than either of them alone.
 */
export function hoursByPerson(
  workRequestId: string,
  timeEntries: any[],
): Map<string, number> {
  const byPerson = new Map<string, number>();
  for (const entry of timeEntries || []) {
    if (String(entry?.status || '').toLowerCase() === 'review') continue;
    const allocations = Array.isArray(entry?.allocations) ? entry.allocations : [];
    for (const a of allocations) {
      if (String(a?.workOrderId || '') !== String(workRequestId)) continue;
      const h = Number(a?.hours);
      if (!Number.isFinite(h) || h <= 0) continue;
      const key = String(entry?.employeeId || '');
      byPerson.set(key, (byPerson.get(key) || 0) + h);
    }
  }
  return byPerson;
}

export function trackJob(input: {
  workRequestId: string;
  timeEntries: any[];
  employeeById: Map<string, TrackerEmployee>;
  /** The burden FACTOR, e.g. 1.30 at 30%. 1 means none configured. */
  burdenFactor: number;
  burdenConfigured: boolean;
  quotedHours: number | null;
  materialOrders: number;
}): TrackedJob {
  const byPerson = hoursByPerson(input.workRequestId, input.timeEntries);

  let hours = 0;
  let labourCost = 0;
  let labourBill = 0;
  let hoursUnpriced = 0;
  let hoursUncosted = 0;

  const people: PersonOnJob[] = [...byPerson.entries()].map(([id, h]) => {
    const emp = input.employeeById.get(id);
    const wage = emp?.wage ?? null;
    const billRate = emp?.billRate ?? null;
    /*
     * Burden applied exactly once, on the wage, and the unburdened wage is
     * never used as a cost anywhere below. Rounding happens on the product
     * rather than the rate: rounding the rate first multiplies the error by
     * the hours, which on a 160-hour line is cents of drift on a figure
     * somebody will check.
     */
    const costRate = wage === null ? null : round2(wage * input.burdenFactor);

    hours += h;
    if (costRate === null) hoursUncosted += h; else labourCost += costRate * h;
    if (billRate === null) hoursUnpriced += h; else labourBill += billRate * h;

    return {
      employeeId: id,
      name: String(emp?.name || 'Unknown'),
      hours: round2(h),
      wage,
      costRate,
      billRate,
      cost: costRate === null ? null : round2(costRate * h),
      bill: billRate === null ? null : round2(billRate * h),
    };
  }).sort((a, b) => b.hours - a.hours);

  /*
   * Named rather than scored. "4h have no bill rate" is something to go and
   * fix; a confidence percentage is something to nod at.
   */
  const gaps: string[] = [];
  if (hours === 0) gaps.push('No hours have been clocked against this job yet.');
  if (hoursUncosted > 0) gaps.push(`${round2(hoursUncosted)}h worked by somebody with no pay rate, so that cost is unknown.`);
  if (hoursUnpriced > 0) gaps.push(`${round2(hoursUnpriced)}h worked by somebody with no bill rate, so what it should charge is unknown.`);
  if (!input.burdenConfigured) gaps.push('No labour burden is configured, so these costs are wages only and understate what the hours really cost.');
  if (input.materialOrders === 0) gaps.push('No purchase orders are linked, so material cost is unknown rather than zero.');
  if (input.quotedHours === null) gaps.push('The quote recorded no labour hours, so hours cannot be compared.');

  const hoursVariance = input.quotedHours === null || input.quotedHours === 0
    ? null
    : Math.round(((hours - input.quotedHours) / input.quotedHours) * 1000) / 10;

  return {
    hours: round2(hours),
    labourCost: round2(labourCost),
    labourBill: round2(labourBill),
    hoursUnpriced: round2(hoursUnpriced),
    hoursUncosted: round2(hoursUncosted),
    people,
    hoursVariance,
    gaps,
  };
}
