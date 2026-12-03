/**
 * What each 1099 contractor has been paid, and who is over the threshold.
 *
 * Eric, 2026-12-03: "hr keeps track of 1099 eymployees" — "as well". Both
 * kinds, tracked.
 *
 * WHAT ALREADY EXISTED, AND WHAT DID NOT
 *
 * The COSTING difference is already right and is the more important half:
 * `employeeRates.ts` applies no burden to a `w9` hour, and its own comment
 * calls that "the single most important line here". Nothing needed doing
 * there.
 *
 * What did not exist is any record of what a contractor was PAID over a year.
 * `/payroll-report` computes gross per person from the timesheets, and never
 * reads `workerType` — so a 1099 contractor and a W-2 employee come out of it
 * indistinguishable. A `PayrollRun` stores only `totalGross` and
 * `employeeCount`, so the runs cannot answer it either. At year end there was
 * nothing to total.
 *
 * WHERE THE TRUTH ABOUT WORKER TYPE LIVES
 *
 * On the HR roster (`hr_employees_<owner>`), not on the `time_employee:`
 * record the payroll report reads. Codey Parsons is `w9` on the roster and his
 * timesheet record carries no worker type at all. So the roster has to be
 * joined in, and anybody the roster does not mention is UNKNOWN rather than
 * assumed.
 *
 * UNKNOWN IS ITS OWN ANSWER, deliberately, and this is the one judgement in
 * the file. `employeeRates` defaults an unknown worker to burdened — the safe
 * direction when the question is "what did this hour cost us", because it
 * overstates rather than understates. The safe direction here is the opposite:
 * defaulting an unknown to W-2 would quietly drop a contractor out of the
 * 1099 list, and a missing 1099 is a filing somebody finds out about later.
 * So they are counted, named, and reported as needing a worker type.
 *
 * NOT TAX ADVICE. The $600 figure is the IRS reporting threshold for a
 * 1099-NEC and it is here so the report can say "this one is over it" — the
 * filing itself, and whether an exception applies, is for whoever does Eric's
 * books.
 *
 * Pure. The route does the reading.
 */

/** The IRS reporting threshold for a 1099-NEC. For his accountant to confirm. */
export const REPORTABLE_1099_DOLLARS = 600;

export type WorkerKind = 'w2' | 'w9' | 'unknown';

const str = (v: unknown): string => String(v ?? '').trim();
const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/** How a roster row and a timesheet row are recognised as the same person. */
function samePerson(roster: any, timesheet: any): boolean {
  const rosterId = str(roster?.id).toLowerCase();
  const sheetId = str(timesheet?.id).toLowerCase();
  if (rosterId && sheetId && rosterId === sheetId) return true;

  const rosterEmail = str(roster?.email).toLowerCase();
  const sheetEmail = str(timesheet?.email).toLowerCase();
  if (rosterEmail && sheetEmail && rosterEmail === sheetEmail) return true;

  /*
   * The name, last. Eric's roster row is `firstName: 'ericerb555'` with an
   * empty email and his timesheet row is `name: 'ericerb555'`, so without this
   * the owner's own hours would read as an unknown worker type.
   */
  const rosterName = `${str(roster?.firstName)} ${str(roster?.lastName)}`.trim().toLowerCase();
  const sheetName = str(timesheet?.name).toLowerCase();
  return Boolean(rosterName && sheetName && rosterName === sheetName);
}

/**
 * Which kind of worker this is, according to the roster.
 *
 * `w9` only when the roster says so — the spelling is `'w2' | 'w9'`, never the
 * literal "1099", because `HREmployeeHub` coerces anything that is not exactly
 * `'w9'` back to `'w2'` and writing "1099" files a contractor as an employee.
 */
export function workerKindOf(timesheet: any, roster: unknown): WorkerKind {
  const rows = Array.isArray(roster) ? roster : [];
  const row = rows.find((r) => r && samePerson(r, timesheet));
  if (!row) return 'unknown';
  const type = str(row.workerType).toLowerCase();
  if (type === 'w9') return 'w9';
  if (type === 'w2') return 'w2';
  return 'unknown';
}

export interface PaidRow {
  employeeId: string;
  employeeName: string;
  workerKind: WorkerKind;
  totalHours: number;
  grossPay: number;
  /** True for a contractor at or over the reporting threshold. */
  reportable: boolean;
}

export interface ContractorSummary {
  rows: PaidRow[];
  contractors: PaidRow[];
  employees: PaidRow[];
  /** Anybody the roster does not classify. Named so they can be fixed. */
  unclassified: PaidRow[];
  contractorGross: number;
  employeeGross: number;
  unclassifiedGross: number;
  /** Contractors at or over the threshold — the ones a 1099 is about. */
  needing1099: PaidRow[];
}

/**
 * Split what the payroll report already computed by worker type.
 *
 * TAKES THE REPORT'S OWN FIGURES rather than recomputing gross from hours and
 * rates. There is one gross-pay calculation in this system and it lives in
 * `/payroll-report`; a second one here would be two answers to "what were they
 * paid", which is the fault this codebase keeps finding.
 */
export function splitByWorkerType(
  payrollRows: unknown,
  roster: unknown,
  timesheets?: unknown,
): ContractorSummary {
  const sheets = Array.isArray(timesheets) ? timesheets : [];
  const rows: PaidRow[] = (Array.isArray(payrollRows) ? payrollRows : [])
    .filter(Boolean)
    .map((row: any) => {
      /*
       * The timesheet record is looked up so the roster can be matched on its
       * email or name, not only on an id — the payroll row carries a name but
       * no address.
       */
      const sheet = sheets.find((s: any) => str(s?.id) === str(row.employeeId))
        || { id: row.employeeId, name: row.employeeName };
      const workerKind = workerKindOf(sheet, roster);
      const grossPay = money(row.grossPay);
      return {
        employeeId: str(row.employeeId),
        employeeName: str(row.employeeName) || str(sheet?.name) || 'Unnamed',
        workerKind,
        totalHours: money(row.totalHours),
        grossPay,
        reportable: workerKind === 'w9' && grossPay >= REPORTABLE_1099_DOLLARS,
      };
    });

  const contractors = rows.filter((r) => r.workerKind === 'w9');
  const employees = rows.filter((r) => r.workerKind === 'w2');
  const unclassified = rows.filter((r) => r.workerKind === 'unknown');
  const sum = (list: PaidRow[]) => money(list.reduce((t, r) => t + r.grossPay, 0));

  return {
    rows,
    contractors,
    employees,
    unclassified,
    contractorGross: sum(contractors),
    employeeGross: sum(employees),
    unclassifiedGross: sum(unclassified),
    needing1099: contractors.filter((r) => r.reportable),
  };
}

/**
 * One line the report can print about the 1099 side.
 *
 * Says the unclassified count out loud when there is one, because a total that
 * silently excludes somebody is worse than one that admits it is incomplete.
 */
export function contractorNote(summary: ContractorSummary): string {
  const { contractors, needing1099, contractorGross, unclassified } = summary;
  if (!contractors.length && !unclassified.length) return 'No 1099 contractors in this period.';

  const parts: string[] = [];
  if (contractors.length) {
    parts.push(
      `${contractors.length} contractor${contractors.length === 1 ? '' : 's'}`
      + ` paid $${contractorGross.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    );
    parts.push(
      needing1099.length
        ? `${needing1099.length} at or over the $${REPORTABLE_1099_DOLLARS} reporting threshold`
        : `none over the $${REPORTABLE_1099_DOLLARS} reporting threshold`,
    );
  }
  if (unclassified.length) {
    parts.push(
      `${unclassified.length} worker${unclassified.length === 1 ? '' : 's'} with no worker type set`
      + ' — not counted either way until somebody says which',
    );
  }
  return `${parts.join('; ')}.`;
}
