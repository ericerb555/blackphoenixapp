/**
 * A PAYROLL RUN: one fortnight, one record, one status that only moves
 * forward.
 *
 * Eric, 2026-12-12: *"lets fix the pre exisiting issues"*.
 *
 * WHAT WAS WRONG. `HREmployeeHub` kept runs in `useState` and persisted them
 * with `saveDual('hr_payroll', ...)`. Approve and Mark Paid called
 * `setPayroll` and nothing else, so the status of a payment run lived in
 * whichever browser pressed the button -- and since every `loadDual` read
 * 404s, it was re-seeded from `SEED_PAYROLL` next time the page opened.
 * Production holds `hr_payroll_<eric>` as an empty array: runs have never
 * reached the server at all, which is why there is nothing here to migrate.
 *
 * ONE RUN PER PERIOD, by construction: the record is filed under
 * `payroll_run:<periodStartKey>`, so a second run for the same fortnight
 * cannot exist. A run was always a fortnight -- the old seed spanned fourteen
 * days and salary divides by 26 -- it just had no name for it.
 *
 * THE GROSS IS COMPUTED HERE, from approved hours and the stored rates, not
 * taken from the browser. `HREmployeeHub` shows `periodPay`, an estimate over
 * every active employee whether or not their hours are approved. An estimate
 * is a fine thing to show and a bad thing to record as what somebody was
 * paid.
 */
import { PAYROLL_STAGES, payrollStage } from "./rosterMerge.ts";
import { hourlyCostRate } from "./employeeRates.ts";

export { PAYROLL_STAGES };

/**
 * Pay periods in a year.
 *
 * 26 fortnights, which is what `HREmployeeHub` has always divided a salary by
 * and what `payPeriod.ts` actually produces. A salaried person is paid this
 * share of their salary for the period regardless of hours worked -- that is
 * what salaried means -- so their gross does NOT come from the timesheet.
 */
export const PERIODS_PER_YEAR = 26;

export type PayrollRunStatus = 'draft' | 'approved' | 'paid';

export interface PayrollRunLine {
  employeeId: string;
  employeeName: string;
  payType: string;
  approvedHours: number;
  gross: number;
  /** Said out loud, because a zero gross against real hours needs explaining. */
  note?: string;
}

export interface PayrollRunRecord {
  periodStart: string;
  periodEnd: string;
  status: PayrollRunStatus;
  totalGross: number;
  employeeCount: number;
  lines: PayrollRunLine[];
  createdAt?: string;
  approvedAt?: string;
  paidAt?: string;
  /** Who moved it last, so a payment record says who agreed to it. */
  lastMovedBy?: string;
}

/** `payroll_run:2026-12-07` — the period's own start key, so one run per period. */
export function runKeyFor(periodStartKey: string): string {
  return `payroll_run:${String(periodStartKey || '').trim()}`;
}

/**
 * May this run move from `from` to `to`?
 *
 * Forward only, one rung at a time, and never off the end. `draft -> paid`
 * skips the approval that is the whole point of the fortnight work, so it is
 * refused as well -- a run is paid because it was approved, not instead.
 */
export function canAdvance(from: unknown, to: unknown): boolean {
  const a = payrollStage({ status: from });
  const b = payrollStage({ status: to });
  if (a === -1 || b === -1) return false;
  return b === a + 1;
}

/** Is this a status this ladder knows at all? */
export function isRunStatus(value: unknown): value is PayrollRunStatus {
  return payrollStage({ status: value }) !== -1;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What the business owes for this fortnight, from APPROVED hours only.
 *
 * Unapproved hours are deliberately not in it. The figure has to mean "this is
 * what was agreed", and a total that moves as somebody fills in a timesheet is
 * not a payment record. An employee with hours still waiting simply has a
 * smaller line until the fortnight is approved -- and the fortnight route
 * refuses to approve while anything in it is held, so in practice the run is
 * computed once everything is in.
 *
 * `employees` is the time-tracking roster (`time_employee:`), which is where
 * `payRate` and `payType` actually live.
 */
export function buildRunLines(
  employees: any[],
  entries: any[],
): { lines: PayrollRunLine[]; totalGross: number; employeeCount: number } {
  /*
   * THE FILTER IS HERE, not left to the caller.
   *
   * "The gross is what was approved" has to be true of this function however
   * it is called, or the one caller that forgets to filter records a payment
   * for hours nobody agreed to. The route passes the period's entries whole.
   */
  const approvedEntries = (entries || []).filter((e: any) => e?.approved);

  const hoursById = new Map<string, number>();
  for (const e of approvedEntries) {
    const id = String(e?.employeeId || '');
    if (!id) continue;
    hoursById.set(id, round2((hoursById.get(id) || 0) + (Number(e?.totalHours) || 0)));
  }

  const lines: PayrollRunLine[] = [];
  for (const emp of employees || []) {
    const id = String(emp?.id || '');
    const approvedHours = hoursById.get(id) || 0;
    const payType = String(emp?.payType || 'hourly').toLowerCase();
    const salary = payType === 'salary';

    /* A salaried person is on the run whether or not they filed a timesheet.
       Everybody else is on it because they have approved hours. */
    if (!salary && approvedHours <= 0) continue;

    let gross = 0;
    let note: string | undefined;
    if (salary) {
      const annual = Number(emp?.payRate) || 0;
      gross = round2(annual / PERIODS_PER_YEAR);
      if (annual <= 0) note = 'No salary is set on this employee.';
    } else {
      const rate = hourlyCostRate(emp);
      if (rate === null) {
        note = 'No pay rate is set on this employee, so their hours cost nothing yet.';
      } else {
        gross = round2(rate * approvedHours);
      }
    }

    lines.push({
      employeeId: id,
      employeeName: String(emp?.name || emp?.email || '(unnamed)'),
      payType,
      approvedHours,
      gross,
      ...(note ? { note } : {}),
    });
  }

  /* Hours approved against somebody who is not on the roster at all. Counted
     and named rather than dropped: a shift that pays nobody is a finding. */
  for (const [id, hours] of hoursById) {
    if (lines.some((l) => l.employeeId === id)) continue;
    const name = String(
      approvedEntries.find((e: any) => String(e?.employeeId || '') === id)?.employeeName || '(unknown)',
    );
    lines.push({
      employeeId: id,
      employeeName: name,
      payType: 'unknown',
      approvedHours: hours,
      gross: 0,
      note: 'These hours are approved but this person is not on the employee roster.',
    });
  }

  lines.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  return {
    lines,
    totalGross: round2(lines.reduce((t, l) => t + l.gross, 0)),
    employeeCount: lines.length,
  };
}
