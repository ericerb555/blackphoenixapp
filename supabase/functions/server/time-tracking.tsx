/**
 * Time Tracking API Routes
 * Handles employee time entries, GPS tracking, and payroll integration
 */

import { Hono } from "npm:hono@4.13.19";
import { mayUseJob } from "./jobAccess.ts";
import { splitByWorkerType, contractorNote } from "./contractorPay.ts";
import { normaliseTrades, sanitiseTrades } from "./employeeTrades.ts";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import { shiftStatus, autoClosePunchOut, blockedFromPayroll, reviewReason, AUTO_CLOSE_AFTER_HOURS } from "./shiftLimits.ts";
/* The fortnight an approval and a payment are built on, and the local-day
   arithmetic under it. One rule, imported by the screen as well — see the note
   at the top of payPeriod.ts. */
import {
  localDay, payPeriodOf, shiftPayPeriod, payPeriodLabel, isInPayPeriod,
  payPeriodWeeks, payPeriodWeekOf, payDayFor, payDayLabel, payDayMovedFrom,
  type PayPeriod,
} from "./payPeriod.ts";
/* Which jobs may carry hours, and what happens to a quoted one when they do. */
import { billableJobsFrom, workRequestFromQuotedJob, type BillableJob } from "./billableJobs.ts";
import { activateJobFromHours } from "./jobActivation.ts";

/* A payroll run is a server record now, not a figure in a browser. */
import {
  runKeyFor, canAdvance, isRunStatus, buildRunLines, PAYROLL_STAGES,
  type PayrollRunRecord, type PayrollRunStatus,
} from "./payrollRuns.ts";
/* The board's own definition of a job somebody is expected to turn up to.
   Imported rather than restated: it is exported, it is asserted in
   tests/workBoard.test.ts, and a second copy here would drift from it. */
import { ACTIVE_JOB_STATUSES, CLOSED_JOB_STATUSES } from "./scheduleBoard.ts";
import { hourlyCostRate, hourlyBillRate } from "./employeeRates.ts";

type TimeTrackingVariables = { actor: any; admin: boolean };
const timeTrackingRouter = new Hono<{ Variables: TimeTrackingVariables }>();
// Organisations live in Postgres rather than the key-value store, so the
// employer picker needs a client that can read them.
const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const auth = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
const ADMIN_ROLES = new Set(["owner", "admin", "master_admin", "management", "hr", "human_resources"]);

async function authenticatedActor(c: any) {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data: { user }, error } = await auth.auth.getUser(token);
  return error || !user ? null : user;
}

async function hasAdminAccess(user: any) {
  const metadataRole = String(user?.app_metadata?.role || user?.app_metadata?.accountType || "").toLowerCase();
  if (ADMIN_ROLES.has(metadataRole)) return true;
  // The `user_permissions` fallback that used to be here was dropped
  // 2026-11-17: that table does not exist, so it answered with an error and an
  // empty list on every call. The metadata role above is the whole answer.
  return false;
}

function ownsEmployee(c: any, employeeId: string) {
  return Boolean(c.get("admin") || String(c.get("actor")?.id || "") === String(employeeId || ""));
}

/**
 * Close a shift that has plainly been forgotten, whenever we next look at it.
 *
 * There is no scheduler here, so this runs lazily: any route that reads an
 * employee's active entry calls it first. That is enough, because the only
 * things that care about a stale entry — the timeclock screen, punching in
 * again, payroll — all read it on the way past.
 *
 * It never shortens a real day. Nothing happens before sixteen hours, and what
 * happens then is a closure marked `needsReview` with a placeholder finish time
 * that payroll refuses to accept. Somebody has to say when the person actually
 * stopped. See shiftLimits.ts for why eight hours only nudges.
 */
async function closeIfAbandoned(employeeId: string, activeEntry: any): Promise<any | null> {
  if (!activeEntry?.punchIn) return activeEntry ?? null;
  const status = shiftStatus(activeEntry.punchIn, Date.now(), Number(activeEntry.breakMinutes || 0));
  if (status.state !== "auto-close") return activeEntry;

  const punchOut = autoClosePunchOut(activeEntry.punchIn);
  const totalHours = Math.round(
    ((Date.parse(punchOut) - Date.parse(activeEntry.punchIn)) / 3_600_000
      - Number(activeEntry.breakMinutes || 0) / 60) * 100,
  ) / 100;

  const closed = {
    ...activeEntry,
    punchOut,
    totalHours,
    status: "completed",
    autoClosed: true,
    needsReview: true,
    autoClosedAt: new Date().toISOString(),
    notes: [activeEntry.notes, "Auto-closed: this shift ran past 16 hours. The finish time is a placeholder."]
      .filter(Boolean).join(" — "),
  };

  const dateKey = String(activeEntry.punchIn).split("T")[0];
  await kv.set(`time_entry_history:${employeeId}:${dateKey}:${activeEntry.id}`, closed);
  await kv.del(`time_entry_active:${employeeId}`);

  const employee = await kv.get(`time_employee:${employeeId}`) as any;
  if (employee) {
    employee.status = "clocked-out";
    employee.currentShiftStart = null;
    // Deliberately NOT added to hoursToday/hoursWeek. The number is a
    // placeholder and those totals are read as fact.
    await kv.set(`time_employee:${employeeId}`, employee);
  }

  console.log(`[time] auto-closed abandoned shift ${activeEntry.id} for ${employeeId} after 16h`);
  return null;
}

function requireEmployeeAccess(c: any, employeeId: string) {
  return ownsEmployee(c, employeeId) ? null : c.json({ success: false, error: "You may only access your own time records." }, 403);
}

/**
 * The timesheet record for somebody clocking on for the FIRST time.
 *
 * WHY THIS EXISTS
 *
 * Eric's rule: "we also need to make sure that admin can clock in and out as
 * well as the owner if they are working on a work request that's tracking
 * hours." In a company this size the owner and the administrators are on the
 * tools, and their hours are as real as anybody's.
 *
 * Nothing in the permissions stopped them — `ownsEmployee` already lets a
 * person punch for themselves, and admins already see every work order to
 * allocate against. The wall was this: punch-in reads `time_employee:<id>` and
 * returns "Employee not found" when there is none, and those records are
 * created through the HR hub for staff. An owner who never went through that
 * hub was told they are not an employee.
 *
 * ONLY EVER FOR YOURSELF
 *
 * `selfId` comes from the verified token, and the record is created only when
 * the id being punched IS that id. An admin punching somebody else in still
 * needs that person to exist — otherwise a mistyped employee id would quietly
 * manufacture a new employee and start accruing hours against it.
 *
 * NO PAY RATE, DELIBERATELY
 *
 * Inventing one would be worse than leaving it out. A rate of zero costs their
 * labour at nothing, which understates what the job cost and overstates its
 * margin — the exact fault `jobOutcome` exists to prevent. Left unset, the
 * hours are still recorded and `ratesMissing` reports them as unpriced, which
 * is a gap somebody can see and fill rather than a wrong number nobody can.
 */
async function ensureOwnTimesheet(c: any, employeeId: string): Promise<any | null> {
  const existing = await kv.get(`time_employee:${employeeId}`) as any;
  if (existing) return existing;

  const actor = c.get("actor");
  const selfId = String(actor?.id || "");
  if (!selfId || selfId !== String(employeeId)) return null;

  const meta = actor?.user_metadata || {};
  const now = new Date().toISOString();
  const employee = {
    id: selfId,
    name: String(meta.full_name || meta.name || actor?.email || "Staff member").trim(),
    email: String(actor?.email || "").toLowerCase(),
    role: String(actor?.app_metadata?.role || actor?.app_metadata?.accountType || "staff"),
    status: "clocked-out",
    /**
     * Recorded so the gap is visible in the HR hub rather than inferred from
     * an absent field, and so nobody later reads the missing rate as a
     * deliberate zero.
     */
    needsPayRate: true,
    selfProvisioned: true,
    createdAt: now,
    updatedAt: now,
  };
  await kv.set(`time_employee:${selfId}`, employee);
  console.log(`[time] created a timesheet for ${employee.email || selfId} on first punch — pay rate not set`);
  return employee;
}

function requireAdmin(c: any) {
  return c.get("admin") ? null : c.json({ success: false, error: "Administrator access is required." }, 403);
}

// ─── Work orders and time allocation ────────────────────────────────────────
//
// A "work order" here is a work request — one entity under two names, with no
// separate work_order: records anywhere. Assignment is recorded inconsistently
// across several field spellings depending on which screen did the assigning,
// so all of them are checked rather than picking one and quietly missing jobs.
//
// Employees may only bill time to work orders assigned to them. Labour hours
// drive what a customer is invoiced, so time landing on a job somebody was never
// on is not untidy — it is a wrong invoice.

/**
 * Every work request, across the three keys they have ended up spread over.
 *
 *   all_work_requests        real customer submissions — the live jobs
 *   work_requests            what the property-management routes read and write
 *   work_requests_anonymous  completed jobs kept as marketing showcase pieces
 *
 * The last one is the trap: those eight records are finished projects with
 * before-and-after photos and an approvedForMarketing flag, kept for the public
 * gallery. They are not jobs anybody is going to work on, and offering them as
 * somewhere to bill hours would be offering to bill time to a photograph.
 * Completed requests are dropped for that reason.
 */
/** Shared with the receipts route: four stores, derived in one place. */
/**
 * Finished, or never going to happen. Not a job to book hours against.
 *
 * The prefix test covers the spellings the two lists use between them —
 * `completed` and `complete`, `cancelled` and `canceled` — on top of the
 * board's own `CLOSED_JOB_STATUSES`, rather than keeping a private copy of
 * the list to fall out of step with it.
 */
function jobIsFinished(status: unknown): boolean {
  const s = String(status || "").toLowerCase();
  return CLOSED_JOB_STATUSES.includes(s) || s.startsWith("complet") || s.startsWith("cancel");
}

/**
 * EVERY WORK REQUEST, WITH THE AUTHORITATIVE RECORD WINNING.
 *
 * Eric, 2026-12-13: *"i want to add a active job why are the all quoted?"*,
 * then *"fix the stale array everywhere else too"*.
 *
 * A work request exists TWICE. `wr:<id>` is the record `persistWorkRequest`
 * writes and `advanceJobToActive` stamps. `all_work_requests` is a legacy
 * array beside it, and it does not always catch up. This function read the
 * ARRAY and the `work_request:` prefix, and never the `wr:` keys — so it
 * answered with whatever the array last happened to hold.
 *
 * Measured in production, 2026-12-13:
 *
 *     wr_1795195448482_1wag8    wr: approved    array: pending
 *
 * Michael's job, activated by his own deposit. Every screen reading this
 * function saw it as a pending enquiry: the payroll picker called it quoted
 * and offered to activate it again, and the crew's own job list left it out
 * because it only shows active jobs.
 *
 * SO THE `wr:` RECORD IS READ LAST AND WINS. The array is still read first,
 * because a row that only ever reached the array — two AUDIT test rows in
 * production — must not vanish from the list that decides what a receipt can
 * be matched to. Nothing disappears; the status simply comes from the record
 * that owns it.
 *
 * This replaces a narrow version of the same merge that served the payroll
 * picker alone for about an hour. Folded back in rather than left beside it:
 * two answers to "what is this job's status" is the fault being fixed.
 */
export async function allWorkRequests(): Promise<any[]> {
  const buckets = await Promise.all([
    kv.get("all_work_requests"),
    kv.get("work_requests"),
    kv.get("work_requests_anonymous"),
  ]);
  const rows: any[] = [];
  for (const b of buckets) if (Array.isArray(b)) rows.push(...b);
  const prefixed = (await kv.getByPrefix("work_request:")) as any[] | null;
  if (Array.isArray(prefixed)) rows.push(...prefixed);

  /* First copy of an id wins among the legacy sources, as it always has. */
  const byId = new Map<string, any>();
  for (const r of rows) {
    const id = String(r?.id || "");
    if (id && !byId.has(id)) byId.set(id, r);
  }

  /* Then the authoritative record, merged over the top. */
  for (const r of (((await kv.getByPrefix("wr:")) as any[]) || [])) {
    const id = String(r?.id || "");
    if (!id) continue;
    byId.set(id, { ...(byId.get(id) || {}), ...r });
  }

  return [...byId.values()].filter((r) => !jobIsFinished(r?.status));
}

/** A work request's title, which is spelled differently depending on its origin. */
function workRequestTitle(r: any): string {
  return String(
    r?.title ||
    r?.serviceType ||
    r?.project_type ||
    (r?.description ? String(r.description).split("\n")[0].slice(0, 80) : "") ||
    "Work order",
  );
}

/** And its customer, likewise. */
function workRequestCustomer(r: any): string {
  return String(r?.customerName || r?.clientName || r?.client_name || r?.client_info?.name || "");
}

/** Is this work request assigned to this employee? */
/**
 * THE DAYS THIS PERSON IS ACTUALLY BOOKED ON.
 *
 * Eric, 2026-12-01: *"cant the portals attache the active jobs and clock in and
 * out"*.
 *
 * They could not, and this is why. `assignedToEmployee` below matches fields on
 * the WORK REQUEST — assignedToEmail, assignedTo, assignedEmployeeId and the
 * rest — because that is what the old assign screen wrote. The crew booking
 * writes APPOINTMENTS instead, one per person, which is what keeps the diary
 * and the availability rule honest. So a crew booked for Thursday appeared on
 * the schedule, on the job and in the office's notification, and not in the
 * portal of any of the three people going.
 *
 * An appointment is the better assignment anyway: it carries the DAY. A work
 * request field can only say "this is yours", never "you are on it Thursday at
 * eight", which is the thing somebody opening their portal at seven in the
 * morning needs.
 *
 * Read as an addition rather than a replacement. The old fields still count —
 * jobs assigned by name in the pipeline are real work and must not vanish
 * because a newer mechanism exists.
 */
async function appointmentsForEmployee(employeeId: string): Promise<any[]> {
  const rows = await kv.getByPrefix("appointment:").catch(() => []);
  return ((rows as any[]) || []).filter(
    (a: any) => a && String(a.employeeId || "") === String(employeeId) && String(a.status || "") !== "cancelled",
  );
}

/**
 * Local YYYY-MM-DD, because UTC calls a New Hampshire evening tomorrow.
 *
 * This WAS a third copy of that arithmetic — `weekDays.ts` carried one for the
 * screens and this file carried its own. `payPeriod.ts` holds the one
 * remaining, because the pay-period boundary has to agree with the day a
 * timesheet is filed under or a fortnight gains and loses days at its edges.
 * The name stays: forty-odd call sites in this file read better as a stamp.
 */
const localDayStamp = localDay;

/** Shared with the receipts route — six field spellings, copied nowhere. */
export function assignedToEmployee(request: any, employee: any, user: any): boolean {
  const email = String(user?.email || employee?.email || "").toLowerCase();
  const name = String(employee?.name || "").trim().toLowerCase();

  const emailFields = [
    request?.assignedToEmail, request?.assigned_to_email,
    request?.assignedTechnicianEmail, request?.assigned_technician_email,
    request?.employeeEmail, request?.employee_email,
  ];
  if (email && emailFields.some((v: any) => String(v || "").toLowerCase() === email)) return true;

  // The assign screen writes a free-text crew or technician name, so a name
  // match is the only link available for anything assigned that way. Exact
  // match only — a substring would attach one person's hours to another's job.
  const nameFields = [request?.assignedTo, request?.assigned_to, request?.assignedTech, request?.crewName];
  if (name && nameFields.some((v: any) => String(v || "").trim().toLowerCase() === name)) return true;

  const ids = [request?.assignedEmployeeId, request?.employeeId];
  return Boolean(employee?.id && ids.some((v: any) => String(v || "") === String(employee.id)));
}

/**
 * THE KEY A TIME ENTRY IS ACTUALLY FILED UNDER.
 *
 * Five routes used to rebuild it: `time_entry_history:<employee>:<date>:<id>`
 * with the date taken from `new Date(entry.punchIn).toISOString()`. That is the
 * UTC date, and the entry was not necessarily filed under it — `punch-out`
 * files under the date it is called on, and a hand-entered day files under the
 * local date of the shift. Any shift finishing after 7pm in New Hampshire is
 * already a day apart from its own UTC stamp.
 *
 * So `kv.set` with a rebuilt key did not update the entry. It wrote a SECOND
 * ROW with the same id under a different date, and nothing reads these rows by
 * id — `hours-summary` and `payroll-report` both sum every row they find. One
 * approval could therefore pay a shift twice.
 *
 * Checked against the live store on 2026-12-01: one history row exists and its
 * key is already a day away from its UTC punch-in stamp, so the next approval
 * would have been the first duplicate. No duplicates to clean up yet.
 *
 * The fix is to stop guessing. The key is looked up, and only invented when
 * the entry genuinely has no row yet — and then from the LOCAL date, which is
 * the convention a human reading a timesheet means.
 */
async function historyKeyFor(entry: any): Promise<string> {
  const employeeId = String(entry?.employeeId || "");
  const id = String(entry?.id || "");
  const keys = (await kv.getKeysByPrefix(`time_entry_history:${employeeId}:`).catch(() => [])) as string[];
  const found = keys.find((k) => k.endsWith(`:${id}`));
  if (found) return found;
  const when = new Date(entry?.punchIn || Date.now());
  const day = Number.isNaN(when.getTime()) ? localDayStamp() : localDayStamp(when);
  return `time_entry_history:${employeeId}:${day}:${id}`;
}

/**
 * HOURS ON AN ENTRY THAT ARE ACTUALLY ON A JOB.
 *
 * Was written out inline in five places — the allocations route, the manual
 * entry, the finish-time correction, the shift-times correction and the week
 * grid's reply. All five did `round(sum * 100) / 100`; one of them disagreeing
 * about the rounding would be a payroll figure that disagrees with the screen
 * that produced it.
 */
function allocatedOf(entry: any): number {
  const rows = Array.isArray(entry?.allocations) ? entry.allocations : [];
  return Math.round(rows.reduce((sum: number, a: any) => sum + Number(a?.hours || 0), 0) * 100) / 100;
}

/** Hours on an entry that are on no job yet. Payroll cannot take these. */
function unallocatedOf(entry: any): number {
  return Math.round((Number(entry?.totalHours || 0) - allocatedOf(entry)) * 100) / 100;
}

/**
 * WHEN A SHIFT HAPPENED, for filing it in a week or a pay period.
 *
 * Four spellings, in this order, because an entry does not always have the
 * first: a day typed in as hours has no `punchOut`, and a row rescued from an
 * old screen may have only `createdAt`. `hours-summary` already chose this
 * order; a pay period has to agree with it or the same shift lands in one
 * fortnight on one screen and the next on another.
 */
function shiftWhen(entry: any): Date | null {
  const when = new Date(entry?.punchOut || entry?.completedAt || entry?.punchIn || entry?.createdAt);
  return Number.isNaN(when.getTime()) ? null : when;
}

/**
 * APPROVE ONE SHIFT FOR PAYROLL. The whole of what approval means.
 *
 * Extracted from `POST /entries/:id/approve` on 2026-12-12 — the route's body
 * is this function now, not a copy of it — because bi-weekly approval
 * approves a fortnight of shifts and must do to each one exactly what the
 * single-shift button does. Two implementations of "approved" is how a shift
 * ends up frozen on one screen and payable on another.
 *
 * Two things it will not do:
 *
 *   • a shift flagged for review is refused, with the reason the screen
 *     already shows. An auto-closed shift carries a placeholder finish time,
 *     and paying a placeholder is paying a guess.
 *   • a shift already approved is left ALONE, and reported as a success. The
 *     route used to re-stamp `approvedAt` on a second call; a fortnight
 *     approved twice would have moved the approval time on every shift in it,
 *     which is the one field saying when somebody actually agreed to pay.
 */
interface ApprovalOutcome {
  ok: boolean;
  entry?: any;
  /** True when payroll had already taken this shift, so nothing was written. */
  alreadyApproved?: boolean;
  error?: string;
  needsReview?: boolean;
}

/*
 * A FLAT result rather than a discriminated union, deliberately: this server
 * compiles with `strict: false` and `strictNullChecks: false`
 * (`tsconfig.server.json`), and without them TypeScript will not narrow
 * `{ ok: true } | { ok: false }` on a check of `ok` -- every caller then fails
 * to see `error`. Worth knowing before "improving" this signature.
 */
async function approveOneEntry(entry: any): Promise<ApprovalOutcome> {
  if (blockedFromPayroll(entry)) {
    return { ok: false, error: reviewReason(entry), needsReview: true };
  }
  if (entry?.approved) return { ok: true, entry, alreadyApproved: true };

  const updated = { ...entry, approved: true, approvedAt: new Date().toISOString() };
  /* The key it is actually filed under — see historyKeyFor. Rebuilding it here
     is what would have written a second, approved copy of the shift. */
  await kv.set(await historyKeyFor(entry), updated);
  return { ok: true, entry: updated, alreadyApproved: false };
}

/** How recently a row was touched, for picking between two of the same entry. */
function lastTouched(row: any): string {
  return [
    row?.approvedAt, row?.allocationsUpdatedAt, row?.submittedAt, row?.withdrawnAt,
    row?.reviewedAt, row?.updatedAt, row?.completedAt, row?.enteredAt, row?.createdAt,
  ].map((v) => String(v || "")).sort().pop() || "";
}

/**
 * ONE ROW PER ENTRY, whatever the store holds.
 *
 * `historyKeyFor` stops new duplicates being made. This is the other half:
 * every read of the history goes through here, so a pair that already exists
 * — from the old rebuilt keys, or from a future mistake — is counted once
 * rather than paid twice. The most recently touched row wins, because that is
 * the one carrying the approval or the split.
 *
 * A row with no id is passed through untouched rather than dropped. Losing
 * somebody's hours would be a worse failure than keeping an odd row.
 */
function oneRowPerEntry(rows: any[]): any[] {
  const byId = new Map<string, any>();
  const idless: any[] = [];
  for (const row of rows || []) {
    const id = String(row?.id || "");
    if (!id) { if (row) idless.push(row); continue; }
    const seen = byId.get(id);
    if (!seen || lastTouched(row) >= lastTouched(seen)) byId.set(id, row);
  }
  return [...byId.values(), ...idless];
}

/**
 * THE JOBS AN EMPLOYEE'S HOURS MAY BE BILLED TO.
 *
 * Assigned to them, or booked onto them by the office — booked counts for the
 * same reason `/my-work-orders` counts it: a crew member can see the job in
 * their portal, and being told "not assigned to you" when they put their hours
 * on it is a wall with nothing behind it. An administrator gets every job,
 * because they reconcile other people's timesheets.
 *
 * Extracted from the allocations route 2026-12-09 rather than copied, because
 * three routes now need the same answer — splitting a shift, entering a day by
 * hand, and an employee correcting their own clock-in. A job the server will
 * refuse must never be offered, and it has to be refused identically in all
 * three.
 */
async function permittedJobsFor(c: any, employeeId: string): Promise<Map<string, any>> {
  const employee = await kv.get(`time_employee:${employeeId}`);
  const requests = await allWorkRequests();
  const bookedJobIds = new Set(
    (await appointmentsForEmployee(String(employeeId)))
      .map((a: any) => String(a.workRequestId || a.estimateId || ""))
      .filter(Boolean),
  );
  const permitted = new Map<string, any>();
  for (const r of requests) {
    const mine = assignedToEmployee(r, employee, c.get("actor")) || bookedJobIds.has(String(r.id));
    if (c.get("admin") || mine) permitted.set(String(r.id), r);
  }

  /*
   * AND, FOR AN ADMINISTRATOR, THE QUOTED JOBS.
   *
   * Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
   * attach hours too"*. Five of the thirteen quoted jobs have no work request
   * at all, so they are in no `allWorkRequests()` answer and were refused with
   * "not assigned to you" — the job record is built when the hours land, by
   * `promoteQuotedJobs`.
   *
   * An EMPLOYEE is unaffected. Their list is still the jobs assigned to or
   * booked for them, which is what Eric asked for on 2026-12-05 after seven
   * `pending` work orders belonging to nobody showed up in the crew's portal.
   */
  if (c.get("admin")) {
    for (const job of await billableJobs()) {
      if (permitted.has(job.id)) continue;
      permitted.set(job.id, { id: job.id, title: job.title, customerName: job.customer, quoted: true });
    }
  }

  return permitted;
}

/**
 * A SHIFT ALREADY ON THIS TIMESHEET COVERING THE SAME MINUTES.
 *
 * The check that costs money when it is missing. A day that was clocked and
 * then also entered by hand, or corrected onto hours already in the payroll
 * queue, is a day paid twice.
 *
 * THREE DAYS OF KEYS ARE READ, not one. The history key carries the LOCAL day
 * of the punch-in, so an overnight shift's hours sit under the day it started:
 * the day before the morning it runs into, and the day after an evening this
 * one runs back into.
 *
 * `excludeEntryId` is how a correction avoids clashing with itself.
 */
async function overlappingShift(
  employeeId: string,
  punchIn: Date,
  punchOut: Date,
  excludeEntryId = "",
): Promise<any | null> {
  const neighbours: any[] = [];
  for (const offset of [-1, 0, 1]) {
    const day = localDayStamp(new Date(punchIn.getTime() + offset * 24 * 60 * 60 * 1000));
    neighbours.push(
      ...((await kv.getByPrefix(`time_entry_history:${employeeId}:${day}`).catch(() => [])) as any[]),
    );
  }
  for (const other of oneRowPerEntry(neighbours.filter(Boolean))) {
    if (excludeEntryId && String(other?.id || "") === String(excludeEntryId)) continue;
    const otherIn = Date.parse(String(other?.punchIn || ""));
    const otherOut = Date.parse(String(other?.punchOut || other?.punchIn || ""));
    if (!Number.isFinite(otherIn) || !Number.isFinite(otherOut)) continue;
    const overlaps = punchIn.getTime() < otherOut && otherIn < punchOut.getTime();
    if (overlaps) return other;
  }
  return null;
}

/**
 * A DATE AND TWO WALL-CLOCK TIMES, READ THE WAY A PERSON MEANS THEM.
 *
 * Shared by the hand-entered day and the employee's own correction, so one
 * screen cannot be stricter than the other. `new Date("2026-11-29T08:00")`
 * with no zone is local, which is the convention every screen in this app
 * renders a shift back in. The UTC date would move a New Hampshire evening
 * onto the next day for five hours of every day.
 *
 * A finish before the start is an overnight shift, not a mistake — 22:00 to
 * 06:00 is a real pattern here — so it rolls to the next day rather than being
 * refused. Refusing it would get it entered as two half-shifts, and the hours
 * would be right on the wrong days.
 */
function readShiftWindow(
  date: string,
  start: string,
  finish: string,
  breakMinutes: number,
): { punchIn: Date; punchOut: Date; totalHours: number; crossedMidnight: boolean; error?: undefined }
  | { error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { error: "A date is required, as YYYY-MM-DD." };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(finish)) {
    return { error: "A start and a finish time are required, as HH:MM." };
  }

  const punchIn = new Date(`${date}T${start}:00`);
  let punchOut = new Date(`${date}T${finish}:00`);
  if (Number.isNaN(punchIn.getTime()) || Number.isNaN(punchOut.getTime())) {
    return { error: "That date and time did not read as a real time." };
  }

  let crossedMidnight = false;
  if (punchOut.getTime() <= punchIn.getTime()) {
    punchOut = new Date(punchOut.getTime() + 24 * 60 * 60 * 1000);
    crossedMidnight = true;
  }

  /* Future work is a booking, which is what the crew route is for. */
  if (punchIn.getTime() > Date.now()) {
    return { error: "That day has not happened yet. Book a crew for it instead of entering hours." };
  }

  const grossHours = (punchOut.getTime() - punchIn.getTime()) / 3_600_000;
  const totalHours = Math.round((grossHours - breakMinutes / 60) * 100) / 100;
  if (totalHours <= 0) {
    return { error: "The break is longer than the shift." };
  }
  if (grossHours > AUTO_CLOSE_AFTER_HOURS) {
    return {
      error: `That is ${Math.round(grossHours)} hours. A shift over ${AUTO_CLOSE_AFTER_HOURS} has to be entered as separate days.`,
    };
  }

  return { punchIn, punchOut, totalHours, crossedMidnight };
}

/**
 * HOW MANY HOURS ARE ALREADY ON ONE DAY.
 *
 * Entries are filed under the LOCAL day of their punch-in, which is what makes
 * this one read rather than a scan of the whole history.
 *
 * It exists because of hours-only days. A day with clock times is protected by
 * `overlappingShift` — two shifts cannot cover the same minutes. A day entered
 * as a bare number of hours has no minutes to compare, so "8" typed twice into
 * the same Tuesday would be sixteen hours nobody worked and no interval test
 * would ever see it. Every hand-entered day is held to a ceiling on the day as
 * well, which catches that.
 */
async function hoursAlreadyOnDay(
  employeeId: string,
  dateKey: string,
  excludeEntryId = "",
): Promise<number> {
  const rows = (await kv.getByPrefix(`time_entry_history:${employeeId}:${dateKey}`).catch(() => [])) as any[];
  const sum = oneRowPerEntry(rows.filter(Boolean))
    .filter((e: any) => !excludeEntryId || String(e?.id || "") !== excludeEntryId)
    .reduce((n: number, e: any) => n + (Number(e?.totalHours) || 0), 0);
  return Math.round(sum * 100) / 100;
}

/** A split that was refused, and why, in the shape a route can return. */
interface SplitRefusal {
  error: string;
  status: 400 | 403;
  figures?: Record<string, number>;
}

/** A split that stands up: cleaned lines, and what they come to. */
interface CleanedSplit {
  cleaned: any[];
  allocated: number;
  remaining: number;
  /* No optional `error` here on purpose: declaring one would stop
     `"error" in split` from narrowing, because the property would be allowed
     to exist on both halves of the union. */
}

/**
 * ONE SHIFT'S HOURS ACROSS SEVERAL JOBS — CLEANED, CHECKED AND RECONCILED.
 *
 * Extracted from the allocations route 2026-12-09, when the week grid needed
 * to write a split day in a single call: Eric asked that *"if they need to
 * split time on muliple job on a single day that can do that to"*, and a grid
 * that creates a day and then patches it twice is two ways for a day to end up
 * half-written. Copying this instead would have been two answers to "does this
 * split add up", which is the question a customer's invoice and somebody's
 * wage both depend on.
 *
 * WHAT IT ENFORCES, all of it already argued where it came from:
 *   • every line names a job, with a usable number of hours on it
 *   • the job is one this person is actually on (`permittedJobsFor`)
 *   • the same job does not appear twice — merging it silently would hide it
 *   • the lines do not add to MORE than the shift: over-allocation is not a
 *     work-in-progress state, it is simply wrong
 *   • a sub-hundredth rounding gap on a COMPLETE split is absorbed onto the
 *     largest line, so what is stored reconciles exactly
 *
 * A PARTIAL split is allowed through, because somebody halfway through
 * assigning a day should not lose the rows they have filled in. Reconciliation
 * is the gate at `/entries/:id/submit`, which is where the hours become money.
 */
async function cleanAllocations(
  c: any,
  employeeId: string,
  incoming: any[],
  total: number,
): Promise<CleanedSplit | SplitRefusal> {
  if (incoming.length > 40) {
    return { error: "That is more splits than a single shift can sensibly carry.", status: 400 };
  }

  const permitted = await permittedJobsFor(c, employeeId);

  const cleaned: any[] = [];
  for (const a of incoming) {
    const workOrderId = String(a?.workOrderId || "").trim();
    const hours = Number(a?.hours);
    if (!workOrderId) return { error: "Every line needs a work order.", status: 400 };
    if (!Number.isFinite(hours) || hours <= 0) {
      return { error: `"${workOrderId}" has no usable number of hours.`, status: 400 };
    }
    const wo = permitted.get(workOrderId);
    if (!wo) {
      return {
        error: `Work order ${workOrderId} is not assigned to you, so time cannot be billed to it.`,
        status: 403,
      };
    }
    cleaned.push({
      workOrderId,
      workOrderTitle: workRequestTitle(wo),
      hours: Math.round(hours * 100) / 100,
      note: String(a?.note || "").slice(0, 300),
    });
  }

  const ids = cleaned.map((a) => a.workOrderId);
  if (new Set(ids).size !== ids.length) {
    return { error: "The same work order appears more than once — combine those lines.", status: 400 };
  }

  const allocated = Math.round(cleaned.reduce((sum, a) => sum + a.hours, 0) * 100) / 100;
  const drift = Math.round((allocated - total) * 100) / 100;

  if (drift > 0.01) {
    return {
      error: `Allocated ${allocated}h but only ${total}h were worked — ${Math.abs(drift)}h too many.`,
      status: 400,
      figures: {
        totalHours: total,
        allocatedHours: allocated,
        unallocatedHours: Math.round((total - allocated) * 100) / 100,
      },
    };
  }

  /* One hundredth of an hour — 36 seconds — of slack, because 8.5 hours across
     three jobs is 2.8333 each and no set of hundredths adds back exactly. Only
     a split that is MEANT to be complete gets its rounding absorbed; nudging a
     deliberately partial one would invent hours nobody had assigned. */
  if (Math.abs(drift) <= 0.01 && drift !== 0 && cleaned.length) {
    let biggest = 0;
    for (let i = 1; i < cleaned.length; i++) if (cleaned[i].hours > cleaned[biggest].hours) biggest = i;
    cleaned[biggest].hours = Math.round((cleaned[biggest].hours - drift) * 100) / 100;
  }

  const finalAllocated = Math.round(cleaned.reduce((sum, a) => sum + a.hours, 0) * 100) / 100;
  return {
    cleaned,
    allocated: finalAllocated,
    remaining: Math.round((total - finalAllocated) * 100) / 100,
  };
}

timeTrackingRouter.use("*", async (c, next) => {
  const actor = await authenticatedActor(c);
  if (!actor?.id) return c.json({ success: false, error: "Sign in is required for time tracking." }, 401);
  c.set("actor", actor);
  c.set("admin", await hasAdminAccess(actor));
  await next();
});

/**
 * The work orders this employee is allowed to bill time to.
 *
 * Admins get everything, because they reconcile other people's timesheets.
 */
timeTrackingRouter.get("/my-work-orders/:employeeId", async (c) => {
  const employeeId = c.req.param("employeeId");
  const denial = requireEmployeeAccess(c, employeeId);
  if (denial) return denial;
  try {
    const employee = await kv.get(`time_employee:${employeeId}`);
    if (!employee) return c.json({ success: false, error: "Employee not found" }, 404);

    const requests = await allWorkRequests();
    const isAdmin = c.get("admin");

    /*
     * Booked by appointment as well as assigned by field. See
     * `appointmentsForEmployee`: the crew booking writes one appointment per
     * person, so without this a crew sees none of the jobs they are going to.
     */
    const mineByAppointment = await appointmentsForEmployee(employeeId);
    const bookedJobIds = new Set(
      mineByAppointment
        .map((a: any) => String(a.workRequestId || a.estimateId || ""))
        .filter(Boolean),
    );
    /* The soonest day each job is booked for, so the portal can lead with
       today rather than making somebody read a list to find it. */
    const nextDayByJob = new Map<string, { date: string; time: string }>();
    for (const a of mineByAppointment) {
      const jobId = String(a.workRequestId || a.estimateId || "");
      if (!jobId || !a.date) continue;
      const seen = nextDayByJob.get(jobId);
      if (!seen || String(a.date) < seen.date) {
        nextDayByJob.set(jobId, { date: String(a.date), time: String(a.time || "") });
      }
    }

    /*
     * REAL ACTIVE JOBS ONLY.
     *
     * Eric, 2026-12-05: *"the employee portal need to be adjusted still they
     * should only show real active jobs"*.
     *
     * `allWorkRequests()` already drops the finished ones, so nothing
     * completed or cancelled reached here. What it does NOT do is require a
     * job to have started: a `pending` enquiry — somebody filling in the
     * public form, with no crew on it and no date — was still a row in this
     * list, and the admin branch below returned EVERY request in the business.
     *
     * Measured against production on 2026-12-05: eight work requests, seven
     * of them `pending` with nobody assigned and one `assigned`. So an owner
     * opening the employee portal was shown eight "work orders", seven of
     * which were not jobs and belonged to no one. That is the report.
     *
     * Checked before narrowing it, because hiding a job an employee is on is
     * worse than showing a spare one: no appointment in the store points at a
     * work request at all (the only one is cancelled and carries no
     * `workRequestId`), so nothing booked is lost to this filter.
     */
    const isActiveJob = (r: any) =>
      ACTIVE_JOB_STATUSES.includes(String(r?.status || "").toLowerCase());

    /*
     * AND WHEN IT IS YOUR OWN PORTAL, ONLY YOUR OWN JOBS.
     *
     * Eric, 2026-12-05: *"scope it to jobs assigned to me"*.
     *
     * `isAdmin ? requests` handed an administrator every job in the business,
     * which is right for the office reconciling somebody else's timesheet and
     * wrong for the owner looking at his own portal: it listed the crew's work
     * as his.
     *
     * So the breadth now follows WHOSE list is being asked for, not who is
     * asking. Your own id gets your own jobs whatever your role. Another
     * person's id keeps the wide list, because `TimeEntriesPanel` builds its
     * allocation dropdown from this route per employee, and `mayUseJob`
     * genuinely does let an administrator allocate against any job — narrowing
     * that would take away a power the office actually has.
     */
    const askingAboutSelf = String(employeeId) === String(c.get("actor")?.id || "");

    const mine = (isAdmin && !askingAboutSelf
      ? requests
      : requests.filter((r) => (
        assignedToEmployee(r, employee, c.get("actor")) || bookedJobIds.has(String(r.id))
      ))
    ).filter(isActiveJob);

    const today = localDayStamp();

    return c.json({
      success: true,
      workOrders: mine.map((r) => ({
        id: String(r.id),
        title: workRequestTitle(r),
        status: String(r.status || ""),
        customer: workRequestCustomer(r),
        location: String(r.location || r.propertyAddress || [r.city, r.state].filter(Boolean).join(", ") || ""),
        /*
         * When they are on it, and whether that is today. Null for a job
         * assigned by field with no appointment behind it — which is honest:
         * nobody has said which day.
         */
        bookedFor: nextDayByJob.get(String(r.id)) || null,
        onToday: nextDayByJob.get(String(r.id))?.date === today,
      })),
      /* Every appointment of theirs, so a day with two jobs reads as two. */
      myDay: mineByAppointment
        .filter((a: any) => String(a.date || "") === today)
        .map((a: any) => ({
          appointmentId: String(a.id),
          workRequestId: String(a.workRequestId || a.estimateId || ""),
          time: String(a.time || ""),
          hours: Number(a.estimatedHours) || null,
          address: String(a.address || ""),
          crewSize: Number(a.crewSize) || 1,
          recordedAfterTheFact: Boolean(a.recordedAfterTheFact),
        }))
        .sort((a: any, b: any) => a.time.localeCompare(b.time)),
      // Said out loud so an empty list is not read as "no work assigned" when it
      // actually means nobody has been assigned to anything yet.
      totalWorkRequests: requests.length,
      scope: isAdmin ? "all" : "assigned",
    });
  } catch (error) {
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Get all employees with time tracking status
timeTrackingRouter.get("/employees", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const employees = await kv.getByPrefix("time_employee:");
    
    // Get active time entries for each employee
    const activeEntries = await kv.getByPrefix("time_entry_active:");
    
    // Merge employee data with active entries
    const employeesWithStatus = employees.map((emp: any) => {
      const activeEntry = activeEntries.find((entry: any) => 
        entry.employeeId === emp.id && entry.status === 'active'
      );
      
      return {
        ...emp,
        currentEntry: activeEntry || null,
        isActive: !!activeEntry,
        /*
         * THE RATES, RESOLVED HERE SO NOBODY RESOLVES THEM TWICE.
         *
         * Eric, 2026-12-08: *"i shouldnt have to add the eymployees rates
         * that should be brought in automatically"*. They are on the record
         * already — what was missing is them reaching the screen that logs
         * hours, which typed a name as free text and a rate by hand.
         *
         * `employeeRates` knows that a salaried person's hourly wage is their
         * salary over 2,080 hours and an hourly one's is their payRate. A
         * browser working that out again is a second copy of a payroll rule,
         * and the copy that misses a fix is the one that quietly costs a job
         * wrongly. So the figures are sent resolved.
         *
         * `cost` is what the hour COSTS US and is what a job's labour is
         * priced at. `bill` is what it is charged out at and belongs wherever
         * a customer's figure is worked out. They are nested rather than
         * flattened so neither can be mistaken for the raw `payRate` field
         * sitting beside them in the spread above.
         */
        rates: { cost: hourlyCostRate(emp), bill: hourlyBillRate(emp) },
      };
    });
    
    return c.json({
      success: true,
      employees: employeesWithStatus,
      count: employeesWithStatus.length
    });
  } catch (error) {
    console.error("Error fetching employees:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Get specific employee
timeTrackingRouter.get("/employees/:id", async (c) => {
  const employeeId = c.req.param("id");
  const denial = requireEmployeeAccess(c, employeeId);
  if (denial) return denial;
  try {
    // The active entry is settled first, because closing an abandoned shift
    // also flips the employee's status — reading the employee before that would
    // hand the timeclock a record still saying "clocked in".
    const activeEntry = await closeIfAbandoned(employeeId, await kv.get(`time_entry_active:${employeeId}`));

    const employee = await kv.get(`time_employee:${employeeId}`);
    if (!employee) {
      return c.json({ success: false, error: "Employee not found" }, 404);
    }

    // Get recent entries (last 30 days)
    const allEntries = await kv.getByPrefix(`time_entry_history:${employeeId}:`);
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const recentEntries = allEntries.filter((entry: any) =>
      new Date(entry.punchIn).getTime() > thirtyDaysAgo
    );

    return c.json({
      success: true,
      employee,
      activeEntry: activeEntry || null,
      // How long they have been on the clock, and whether to put the punch-out
      // prompt in front of them. Computed here rather than in the browser so
      // every screen showing a running shift agrees about it.
      shift: activeEntry
        ? shiftStatus(activeEntry.punchIn, Date.now(), Number(activeEntry.breakMinutes || 0))
        : null,
      // Entries payroll will refuse until somebody sets a real finish time.
      needsReview: recentEntries
        .filter((e: any) => blockedFromPayroll(e))
        .map((e: any) => ({ id: e.id, punchIn: e.punchIn, reason: reviewReason(e) })),
      recentEntries
    });
  } catch (error) {
    console.error("Error fetching employee:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Create/Update employee
timeTrackingRouter.post("/employees", async (c) => {
  try {
    const body = await c.req.json();
    const { id, name, role, department, phoneNumber, payRate, payType, billRate, workerType, employerOrgId, assignedProject, trades } = body;
    const denial = requireEmployeeAccess(c, id);
    if (denial) return denial;
    
    if (!id || !name) {
      return c.json({ success: false, error: "Employee ID and name are required" }, 400);
    }
    
    const existing = await kv.get(`time_employee:${id}`) as any;
    const isAdmin = Boolean(c.get("admin"));
    const employee = {
      ...(existing || {}),
      id,
      // A field user can keep their name current but cannot modify pay, role, department, or assignment.
      name: name || existing?.name || c.get("actor")?.email || "Employee",
      role: isAdmin ? (role || existing?.role || 'Employee') : (existing?.role || 'Employee'),
      department: isAdmin ? (department || existing?.department || 'General') : (existing?.department || 'General'),
      phoneNumber: isAdmin ? (phoneNumber || existing?.phoneNumber || '') : (existing?.phoneNumber || ''),
      /**
       * What we PAY. Hourly for an hourly employee, ANNUAL for a salaried one —
       * `payType` says which, and `hourlyCostRate` is the only thing that
       * should convert it. Never multiply this by hours directly.
       */
      payRate: isAdmin ? Number(payRate ?? existing?.payRate ?? 0) : Number(existing?.payRate || 0),
      payType: isAdmin
        ? (String(payType || existing?.payType || 'hourly').toLowerCase() === 'salary' ? 'salary' : 'hourly')
        : (existing?.payType || 'hourly'),
      /**
       * W-2 or W-9: how this person is engaged, not how they are paid.
       *
       * Eric: "make sure we can choose a hourly w-2 or w-9 employee status
       * too." It is a SEPARATE axis from `payType`, deliberately. A W-2 can be
       * hourly or salaried; a W-9 contractor is neither — they invoice. Folding
       * the two together would have put a tax classification into the field
       * that decides whether to divide a figure by 2,080, which is the division
       * that turns a salary into an hourly cost.
       *
       * Admin-only for the same reason as the rates: this is a payroll and
       * liability classification, not a preference, and getting it wrong is a
       * tax question rather than a display one.
       *
       * NOTE ON COST: a W-2 hour costs more than the pay rate — employer FICA,
       * unemployment, workers' compensation. Nothing here models that burden
       * yet, so W-2 labour is costed at the bare rate and the margin on it
       * reads slightly better than it is. Recorded rather than quietly
       * adjusted, because the multiplier is Eric's to set.
       */
      workerType: isAdmin
        ? (String(workerType || existing?.workerType || 'w2').toLowerCase() === 'w9' ? 'w9' : 'w2')
        : (existing?.workerType || 'w2'),
      /**
       * Which organisation employs this person.
       *
       * Eric: "as long as i can link them to what company." Employees were one
       * flat list with no company at all, implicitly the operator's.
       *
       * UNSET IS NOT EXCLUDED. A reader that filters on this must treat a
       * missing value as the operator's rather than as nobody's — scoping a
       * list that was never scoped is how a crew member silently disappears
       * from a rota, and a van that does not arrive costs more than a wrong
       * label. Admin-only, like the rates.
       */
      employerOrgId: isAdmin
        ? (employerOrgId ?? existing?.employerOrgId ?? null)
        : (existing?.employerOrgId ?? null),
      /**
       * What we CHARGE for an hour of their time. Always hourly, whatever the
       * pay type. The gap between this and the cost is the labour margin, which
       * is the whole reason both are kept.
       *
       * Admin-only for the same reason as the pay rate: a field user changing
       * what their own time bills at would change what customers are charged.
       */
      billRate: isAdmin ? Number(billRate ?? existing?.billRate ?? 0) : Number(existing?.billRate || 0),
      assignedProject: isAdmin ? (assignedProject ?? existing?.assignedProject ?? null) : (existing?.assignedProject ?? null),
      /**
       * The trades the scheduler will offer them.
       *
       * Admin-only, for the same reason as the rates: this decides what work
       * lands on somebody. And because an EMPTY list means "offer them
       * anything", a field user who could clear it would be volunteering for
       * every trade on the board — so a non-admin save carries the stored list
       * forward untouched rather than posting an empty one over it.
       *
       * Sanitised to slugs rather than checked against a list of the twelve we
       * sell: the catalogue lives in the front end, and a copy of it here would
       * drift the first time a trade is added. A slug that matches nothing is
       * inert — `candidatesFor` simply never matches it.
       */
      trades: isAdmin ? sanitiseTrades(trades, existing?.trades) : normaliseTrades(existing?.trades),
      status: existing?.status || 'clocked-out',
      hoursToday: Number(existing?.hoursToday || 0),
      hoursWeek: Number(existing?.hoursWeek || 0),
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    
    await kv.set(`time_employee:${id}`, employee);
    
    return c.json({
      success: true,
      employee
    });
  } catch (error) {
    console.error("Error creating/updating employee:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Punch In
timeTrackingRouter.post("/punch-in", async (c) => {
  try {
    const body = await c.req.json();
    const { employeeId, location, projectId, notes } = body;
    const denial = requireEmployeeAccess(c, employeeId);
    if (denial) return denial;
    
    if (!employeeId) {
      return c.json({ success: false, error: "Employee ID is required" }, 400);
    }
    
    /*
     * CLOCKING ON AGAINST A JOB.
     *
     * Eric, 2026-12-01: *"cant the portals attache the active jobs and clock in
     * and out"*. The job is named at the START of the shift now rather than
     * only reconciled at the end: `punch-out` already seeds the whole shift
     * onto `projectId`, so naming it here is what makes the ordinary
     * single-job day need no allocation step at all.
     *
     * `workRequestId` is the name every other screen uses; `projectId` is still
     * read because the mobile app sends that, and a rename would quietly stop
     * attaching anybody's hours.
     */
    let askedForJob = String((body as any)?.workRequestId || projectId || "").trim();
    let jobTitle = "";

    /**
     * WHEN THEY ARE BOOKED ON EXACTLY ONE JOB TODAY, THAT IS THE JOB.
     *
     * Eric, 2026-12-03: "why is the finacial break dow for the job tracker not
     * tracking? its only showing what i entered in."
     *
     * Because every hour ever clocked here landed on no job. Punching in with
     * no job was accepted silently, punch-out seeds the shift's allocation
     * FROM `projectId`, and null in means an empty allocation out — so the
     * hours were real, paid, and attributable to nothing. 180 of them.
     *
     * Requiring a job would be the wrong fix: shop time, training and running
     * for materials are real hours with no job, and a crew member who cannot
     * clock in is a worse problem than one whose hours need sorting out later.
     *
     * So we only fill in what is already known. One booked job today is not a
     * guess — the office put them on it, `mayUseJob` would accept it from them
     * explicitly, and the check below still runs exactly as if they had named
     * it. TWO bookings is a real choice and is left alone rather than being
     * decided by sort order, which is the sort of silent wrong answer this
     * whole area keeps producing.
     *
     * `jobDefaulted` is recorded on the entry so a figure can always be traced
     * back to whether a person chose the job or we inferred it.
     */
    let jobDefaulted = false;
    if (!askedForJob) {
      try {
        const todayStamp = localDayStamp();
        const bookedToday = [...new Set(
          (await appointmentsForEmployee(String(employeeId)))
            .filter((a: any) => String(a.date || "") === todayStamp)
            .map((a: any) => String(a.workRequestId || a.estimateId || ""))
            .filter(Boolean),
        )];
        if (bookedToday.length === 1) {
          askedForJob = bookedToday[0];
          jobDefaulted = true;
        }
      } catch (err: any) {
        /* Never block a punch-in over this. No default is the old behaviour. */
        console.log("[punch-in] could not read today's bookings:", err?.message || err);
      }
    }

    if (askedForJob) {
      const employeeForCheck = await kv.get(`time_employee:${employeeId}`);
      const booked = new Set(
        (await appointmentsForEmployee(String(employeeId)))
          .map((a: any) => String(a.workRequestId || a.estimateId || ""))
          .filter(Boolean),
      );
      const job = (await allWorkRequests()).find((r: any) => String(r.id) === askedForJob);
      /*
       * THE RULE LIVES IN `jobAccess.ts` NOW, because receipts needed the same
       * answer and the note below about a fourth copy applies to this one too.
       * The decision is identical; only its home changed.
       */
      const allowed = mayUseJob({
        jobExists: Boolean(job),
        isAdmin: Boolean(c.get("admin")),
        booked: booked.has(askedForJob),
        assigned: assignedToEmployee(job, employeeForCheck, c.get("actor")),
      });
      /*
       * Refused here rather than at the end of the day. The allocation route
       * would refuse it anyway, and finding that out at five o'clock leaves
       * somebody's hours stranded on a job they were never on.
       */
      if (!allowed) {
        return c.json({
          success: false,
          error: "That job is not yours to clock on to. Ask the office to put you on it first.",
        }, 403);
      }
      jobTitle = workRequestTitle(job);
    }

    /**
     * Get the timesheet, creating one when somebody clocks on for the first
     * time on their own account — see `ensureOwnTimesheet`.
     *
     * Only punch-in does this. Punch-out and breaks are reached with a record
     * already in hand, and a GET that writes a record as a side effect is the
     * kind of thing that creates employees out of a mistyped URL.
     */
    const employee = await ensureOwnTimesheet(c, employeeId);
    if (!employee) {
      return c.json({ success: false, error: "Employee not found" }, 404);
    }

    // Check if already clocked in
    const activeEntry = await closeIfAbandoned(employeeId, await kv.get(`time_entry_active:${employeeId}`));
    if (activeEntry) {
      return c.json({ 
        success: false, 
        error: "Employee is already clocked in",
        activeEntry 
      }, 400);
    }
    
    const now = new Date();
    const entryId = `ENTRY-${employeeId}-${now.getTime()}`;
    
    // Create time entry
    const timeEntry = {
      id: entryId,
      employeeId,
      employeeName: employee.name,
      punchIn: now.toISOString(),
      punchOut: null,
      breakMinutes: 0,
      totalHours: 0,
      location: {
        punchInLocation: location || { lat: 0, lng: 0, address: 'Unknown' }
      },
      projectId: askedForJob || employee.assignedProject,
      // Read back by punch-out when it seeds the shift's allocation.
      projectTitle: jobTitle,
      /* Whether the person named the job or it was taken from their one
         booking for today. See the note where `jobDefaulted` is set. */
      jobDefaulted,
      notes: notes || '',
      status: 'active',
      approved: false,
      createdAt: now.toISOString()
    };
    
    // Store active entry
    await kv.set(`time_entry_active:${employeeId}`, timeEntry);
    
    // Update employee status
    employee.status = 'clocked-in';
    employee.lastPunch = now.toISOString();
    employee.currentShiftStart = now.toISOString();
    employee.location = location;
    employee.updatedAt = now.toISOString();
    
    await kv.set(`time_employee:${employeeId}`, employee);
    
    console.log(`✅ ${employee.name} punched in at ${location?.address || 'unknown location'}`);
    
    return c.json({
      success: true,
      timeEntry,
      employee
    });
  } catch (error) {
    console.error("Error punching in:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Punch Out
timeTrackingRouter.post("/punch-out", async (c) => {
  try {
    const body = await c.req.json();
    const { employeeId, location, notes } = body;
    const denial = requireEmployeeAccess(c, employeeId);
    if (denial) return denial;
    
    if (!employeeId) {
      return c.json({ success: false, error: "Employee ID is required" }, 400);
    }
    
    // Get employee
    const employee = await kv.get(`time_employee:${employeeId}`);
    if (!employee) {
      return c.json({ success: false, error: "Employee not found" }, 404);
    }
    
    // Get active entry
    const activeEntry = await closeIfAbandoned(employeeId, await kv.get(`time_entry_active:${employeeId}`));
    if (!activeEntry) {
      return c.json({ 
        success: false, 
        error: "No active time entry found. Employee is not clocked in." 
      }, 400);
    }
    
    const now = new Date();
    const punchInTime = new Date(activeEntry.punchIn);
    const hoursWorked = (now.getTime() - punchInTime.getTime()) / (1000 * 60 * 60);
    const totalHours = Math.round((hoursWorked - activeEntry.breakMinutes / 60) * 100) / 100;
    
    // Complete time entry
    const completedEntry = {
      ...activeEntry,
      punchOut: now.toISOString(),
      totalHours,
      location: {
        ...activeEntry.location,
        punchOutLocation: location || { lat: 0, lng: 0, address: 'Unknown' }
      },
      notes: notes || activeEntry.notes,
      // Seed the whole shift onto whatever job the entry was punched in against.
      // The ordinary single-job day therefore reconciles with no extra work from
      // anyone, and splitting is only for days that were actually split.
      allocations: activeEntry.projectId
        ? [{
            workOrderId: String(activeEntry.projectId),
            workOrderTitle: String(activeEntry.projectTitle || ''),
            hours: totalHours,
            note: '',
          }]
        : [],
      status: 'completed',
      completedAt: now.toISOString()
    };
    
    // Store in history
    const dateKey = now.toISOString().split('T')[0]; // YYYY-MM-DD
    await kv.set(
      `time_entry_history:${employeeId}:${dateKey}:${activeEntry.id}`, 
      completedEntry
    );
    
    // Remove active entry
    await kv.del(`time_entry_active:${employeeId}`);
    
    // Update employee status and hours
    employee.status = 'clocked-out';
    employee.lastPunch = now.toISOString();
    employee.currentShiftStart = null;
    employee.hoursToday = (employee.hoursToday || 0) + totalHours;
    employee.hoursWeek = (employee.hoursWeek || 0) + totalHours;
    employee.location = location;
    employee.updatedAt = now.toISOString();
    
    await kv.set(`time_employee:${employeeId}`, employee);
    
    console.log(`✅ ${employee.name} punched out. Worked ${totalHours} hours`);
    
    return c.json({
      success: true,
      timeEntry: completedEntry,
      employee,
      hoursWorked: totalHours
    });
  } catch (error) {
    console.error("Error punching out:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Start/End Break
timeTrackingRouter.post("/break", async (c) => {
  try {
    const body = await c.req.json();
    const { employeeId, action } = body; // action: 'start' | 'end'
    const denial = requireEmployeeAccess(c, employeeId);
    if (denial) return denial;
    
    if (!employeeId || !action) {
      return c.json({ 
        success: false, 
        error: "Employee ID and action (start/end) are required" 
      }, 400);
    }
    
    // Get employee
    const employee = await kv.get(`time_employee:${employeeId}`);
    if (!employee) {
      return c.json({ success: false, error: "Employee not found" }, 404);
    }
    
    const now = new Date();
    
    if (action === 'start') {
      // Start break
      employee.status = 'on-break';
      employee.breakStart = now.toISOString();
      employee.lastPunch = now.toISOString();
      employee.updatedAt = now.toISOString();
      
      await kv.set(`time_employee:${employeeId}`, employee);
      
      console.log(`☕ ${employee.name} started break`);
      
      return c.json({
        success: true,
        message: "Break started",
        employee
      });
    } else if (action === 'end') {
      // End break
      if (!employee.breakStart) {
        return c.json({ success: false, error: "No active break found" }, 400);
      }
      
      const breakStart = new Date(employee.breakStart);
      const breakDuration = (now.getTime() - breakStart.getTime()) / (1000 * 60); // minutes
      
      // Update active time entry with break minutes
      const activeEntry = await closeIfAbandoned(employeeId, await kv.get(`time_entry_active:${employeeId}`));
      if (activeEntry) {
        activeEntry.breakMinutes = (activeEntry.breakMinutes || 0) + breakDuration;
        await kv.set(`time_entry_active:${employeeId}`, activeEntry);
      }
      
      employee.status = 'clocked-in';
      employee.breakStart = null;
      employee.lastPunch = now.toISOString();
      employee.updatedAt = now.toISOString();
      
      await kv.set(`time_employee:${employeeId}`, employee);
      
      console.log(`✅ ${employee.name} ended break (${Math.round(breakDuration)} minutes)`);
      
      return c.json({
        success: true,
        message: "Break ended",
        employee,
        breakDuration: Math.round(breakDuration)
      });
    } else {
      return c.json({ success: false, error: "Invalid action. Use 'start' or 'end'" }, 400);
    }
  } catch (error) {
    console.error("Error managing break:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Get time entries for date range
timeTrackingRouter.get("/entries", async (c) => {
  try {
    let employeeId = c.req.query("employeeId");
    if (!c.get("admin")) employeeId = String(c.get("actor")?.id || "");
    const startDate = c.req.query("startDate");
    const endDate = c.req.query("endDate");
    
    let entries: any[] = [];
    
    if (employeeId) {
      // Get entries for specific employee
      entries = oneRowPerEntry(await kv.getByPrefix(`time_entry_history:${employeeId}:`));
    } else {
      // Get all entries
      entries = oneRowPerEntry(await kv.getByPrefix("time_entry_history:"));
    }
    
    // Filter by date range if provided
    if (startDate || endDate) {
      const start = startDate ? new Date(startDate).getTime() : 0;
      const end = endDate ? new Date(endDate).getTime() : Date.now();
      
      entries = entries.filter((entry: any) => {
        const entryTime = new Date(entry.punchIn).getTime();
        return entryTime >= start && entryTime <= end;
      });
    }
    
    // Sort by date descending
    entries.sort((a: any, b: any) => 
      new Date(b.punchIn).getTime() - new Date(a.punchIn).getTime()
    );
    
    return c.json({
      success: true,
      entries,
      count: entries.length
    });
  } catch (error) {
    console.error("Error fetching time entries:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Approve time entry (for payroll)
/**
 * Rewrite how one shift's hours are split across work orders.
 *
 * THE INVARIANT, which is the entire point of this endpoint:
 *
 *   sum(allocations.hours) === entry.totalHours
 *
 * An allocation set that does not add up to the clocked total is a billing
 * record that disagrees with the timesheet it came from — the customer is
 * invoiced for hours nobody worked, or the employee's day is partly unbilled.
 * So it is enforced here, on the server, and not merely in the form. The form is
 * not the part that has to be trusted.
 *
 * Two further rules:
 *   • only work orders assigned to this employee may be billed to, because time
 *     landing on a job they were never on is a wrong invoice, not a typo;
 *   • an approved entry is frozen — once payroll has taken it, it stops moving.
 */
timeTrackingRouter.patch("/entries/:id/allocations", async (c) => {
  try {
    const entryId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));

    const allEntries = oneRowPerEntry(((await kv.getByPrefix("time_entry_history:")) as any[]) || []);
    const entry = allEntries.find((e: any) => e?.id === entryId);
    if (!entry) return c.json({ success: false, error: "Time entry not found" }, 404);

    const denial = requireEmployeeAccess(c, entry.employeeId);
    if (denial) return denial;

    if (entry.approved && !c.get("admin")) {
      return c.json({ success: false, error: "This entry has been approved for payroll and can no longer be changed." }, 409);
    }
    if (entry.status !== "completed") {
      return c.json({ success: false, error: "Punch out before splitting the shift — the total is not final until then." }, 400);
    }

    const incoming = Array.isArray(body.allocations) ? body.allocations : [];
    const total = Math.round(Number(entry.totalHours || 0) * 100) / 100;

    /* Cleaned, checked against the jobs this person is on, and reconciled —
       by the same function the week grid writes a split day through, so a
       split cannot pass one door and be refused at the other. */
    const split = await cleanAllocations(c, String(entry.employeeId), incoming, total);
    if ("error" in split) {
      return c.json({ success: false, error: split.error, ...(split.figures || {}) }, split.status);
    }
    const { cleaned, allocated: finalAllocated, remaining } = split;

    const now = new Date().toISOString();
    // Changing the split withdraws it from payroll. Otherwise payroll could be
    // holding a submission for approval while the hours behind it move.
    const updated = {
      ...entry,
      allocations: cleaned,
      allocationsUpdatedAt: now,
      ...(entry.submittedToPayroll ? { submittedToPayroll: false, payrollStatus: "withdrawn", withdrawnAt: now } : {}),
    };
    await kv.set(await historyKeyFor(entry), updated);
    /* The hours are saved; a quoted job they landed on becomes a live job. */
    await promoteQuotedJobs(c, cleaned);

    return c.json({
      success: true,
      entry: updated,
      totalHours: total,
      allocatedHours: finalAllocated,
      unallocatedHours: remaining,
      // What payroll will say if it is submitted as it stands.
      readyForPayroll: Math.abs(remaining) <= 0.01,
    });
  } catch (error) {
    console.error("Error updating allocations:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * Send a shift to payroll.
 *
 * This is where the reconciliation is enforced, and deliberately not earlier.
 * Punching is never restricted and a half-finished split saves freely — someone
 * assigning a day's hours across three jobs should be able to do it in three
 * sittings without being refused. What must not happen is an unbalanced
 * timesheet reaching payroll, because that is the moment the hours become an
 * invoice and a wage.
 */
/**
 * A DAY THAT HAS ALREADY HAPPENED.
 *
 * Eric, 2026-12-01: *"can i add day from the past and approve them"* — then
 * *"go"*.
 *
 * WHAT WAS MISSING
 *
 * A time entry could only be born from a live punch-in. So when a crew worked
 * Saturday and nobody clocked on, there was no entry to correct, submit or
 * approve — `submit`, `finish-time`, `allocations` and `approve` all operate
 * on an entry that already exists. The hours simply did not exist, and the
 * payroll report is built from approved entries.
 *
 * SO THIS CREATES ONE, AND NOTHING ELSE CHANGES. It writes the same shape
 * `punch-out` leaves behind — `status: "completed"`, punchIn and punchOut as
 * ISO stamps, `totalHours` to two places, breakMinutes deducted — so the
 * entry flows through submit, approve and the payroll report unchanged. A
 * hand-entered day that needed its own path through payroll would be a second
 * definition of an hour worked.
 *
 * MARKED AS HAND-ENTERED, AND THAT IS NOT NEGOTIABLE. `enteredManually`,
 * `enteredBy` and `enteredAt` ride on the record forever. Hours nobody clocked
 * are the ones that get questioned six months later, and the record should
 * answer "who put this in" without anybody having to remember. The same reason
 * `autoClosed` is stamped a few hundred lines up.
 *
 * NOT APPROVED BY BEING CREATED. It lands `submittedToPayroll` so it is sitting
 * in the queue, and approval is still a separate act through the existing
 * route. Eric may do both himself — that is fine and expected — and the
 * record then shows the same person entered and approved it, which is exactly
 * what somebody auditing would want to see rather than one flag hiding both.
 *
 * WHAT IT REFUSES
 *
 *   a future date        this is for recording what happened, not booking
 *   an unknown employee  no timesheet, no hours
 *   finish before start  including the midnight case, which is a real shift
 *                        pattern and needs the date to say so rather than a
 *                        negative duration
 *   an overlap           the one that costs money: a day already clocked, or
 *                        already hand-entered, must not be paid twice
 *   over sixteen hours   the same ceiling `shiftLimits` uses for a live shift
 */
timeTrackingRouter.post("/entries/manual", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const employeeId = String((body as any)?.employeeId || "").trim();
    const date = String((body as any)?.date || "").trim();
    const start = String((body as any)?.start || "").trim();
    const finish = String((body as any)?.finish || "").trim();
    const breakMinutes = Math.max(0, Math.min(600, Number((body as any)?.breakMinutes) || 0));
    const note = String((body as any)?.note || "").slice(0, 500);
    const workRequestId = String((body as any)?.workRequestId || "").trim();

    /*
     * SELF OR ADMIN — 2026-12-09.
     *
     * Eric asked for the employee to be able to do this. The crew worked
     * Saturday and nobody clocked on; the person who worked it should be able
     * to write it up rather than wait on the office to type it for them.
     *
     * `requireEmployeeAccess` is the same gate the punch clock and the hours
     * split already stand behind: your own timesheet, or anybody's if you are an
     * administrator. Nothing about APPROVAL moves — the day lands in the payroll
     * queue `approved: false` exactly as a hand-entered one always has, and an
     * administrator still has to take it. A person may claim hours here; only
     * payroll can pay them.
     */
    const denial = requireEmployeeAccess(c, employeeId);
    if (denial) return denial;
    const selfEntered = !c.get("admin");

    /* An owner or administrator on the tools may have no roster record yet —
       the punch clock creates one on first use for exactly this reason. */
    const employee = (await kv.get(`time_employee:${employeeId}`))
      || await ensureOwnTimesheet(c, employeeId);
    if (!employee) {
      return c.json({ success: false, error: "That person has no timesheet. Add them to the roster first." }, 404);
    }

    /* The job named on a hand-entered day has to exist AND be one this person
       is actually on — so the allocation carries a real title rather than an id
       nobody recognises, and so somebody writing up their own Saturday cannot
       bill it to a job they were never near. An administrator still sees every
       job, which is what `permittedJobsFor` returns for them. */
    let job: any = null;
    if (workRequestId) {
      job = (await permittedJobsFor(c, employeeId)).get(workRequestId) || null;
      if (!job) {
        return selfEntered
          ? c.json({ success: false, error: "You are not on that job, so hours cannot be billed to it." }, 403)
          : c.json({ success: false, error: "That job does not exist." }, 404);
      }
    }

    /*
     * HOURS, OR CLOCK TIMES — and never both.
     *
     * Eric, 2026-12-09: *"allow them to enter how many hours"*. A week grid
     * asking for "8" has nothing to put in a start and a finish, and inventing
     * 07:00–15:00 would print a clock time on a shift nobody clocked. That is
     * precisely the fault `needsReview` exists to flag, and it would be worse
     * here because nothing would mark it.
     *
     * So an hours-only day carries THE DAY AND THE TOTAL AND NO TIMES:
     * `punchOut: null`, `hoursOnly: true`. `punchIn` is noon on that day — an
     * ANCHOR, not a claim. It is what files the entry under the right local day
     * (the history key is built from it) and orders it within the day, and noon
     * is far enough from both ends that no daylight-saving hour can move it to
     * the day before. Every screen that shows a shift reads `hoursOnly` and
     * prints the hours instead of a time.
     *
     * Payroll is unaffected in substance: it pays `totalHours` and only uses
     * `punchIn` to place the shift in a date range.
     */
    const askedHours = (body as any)?.hours;
    const wantsHoursOnly = !start && !finish
      && askedHours !== undefined && askedHours !== null && String(askedHours).trim() !== "";

    let punchIn: Date;
    let punchOut: Date | null;
    let totalHours: number;
    let crossedMidnight = false;

    if (wantsHoursOnly) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return c.json({ success: false, error: "A date is required, as YYYY-MM-DD." }, 400);
      }
      const hours = Math.round(Number(String(askedHours).trim()) * 100) / 100;
      if (!Number.isFinite(hours) || hours <= 0) {
        return c.json({ success: false, error: "How many hours?" }, 400);
      }
      if (hours > AUTO_CLOSE_AFTER_HOURS) {
        return c.json({
          success: false,
          error: `${hours} hours in one day is more than ${AUTO_CLOSE_AFTER_HOURS} — that has to go in as separate days.`,
        }, 400);
      }
      /* The DAY is compared, not the instant. Comparing the noon anchor to
         `Date.now()` would refuse today's hours all morning. */
      if (date > localDayStamp()) {
        return c.json({
          success: false,
          error: "That day has not happened yet. Book a crew for it instead of entering hours.",
        }, 400);
      }
      punchIn = new Date(`${date}T12:00:00`);
      if (Number.isNaN(punchIn.getTime())) {
        return c.json({ success: false, error: "That date did not read as a real date." }, 400);
      }
      punchOut = null;
      totalHours = hours;
    } else {
      /* The date, both ends of the day and the hours they come to — read by
         `readShiftWindow`, which the employee's own correction route reads them
         with too, so neither screen can be stricter than the other. */
      const shift = readShiftWindow(date, start, finish, breakMinutes);
      if ("error" in shift) {
        return c.json({ success: false, error: shift.error }, 400);
      }
      punchIn = shift.punchIn;
      punchOut = shift.punchOut;
      totalHours = shift.totalHours;
      crossedMidnight = shift.crossedMidnight;
    }

    const dateKey = localDayStamp(punchIn);

    /*
     * PAID TWICE — the check that costs money, now in two halves.
     *
     * A day with clock times is held to the interval check as it always was:
     * two shifts must not cover the same minutes. An hours-only day has no
     * minutes to compare, so EVERY hand-entered day is also held to a ceiling
     * on the day — what is already on it plus what is being added. Without
     * that second half, "8" typed twice into the same Tuesday is sixteen hours
     * nobody worked and no interval test would see it.
     */
    if (punchOut) {
      const clash = await overlappingShift(employeeId, punchIn, punchOut);
      if (clash) {
        return c.json({
          success: false,
          error: "Those hours overlap a shift already on this timesheet. Edit that one instead of adding another.",
          clashesWith: clash.id,
        }, 409);
      }
    }

    const already = await hoursAlreadyOnDay(employeeId, dateKey);
    if (Math.round((already + totalHours) * 100) / 100 > AUTO_CLOSE_AFTER_HOURS) {
      return c.json({
        success: false,
        error: `That day already has ${already}h on it. Another ${totalHours}h would put it over `
          + `${AUTO_CLOSE_AFTER_HOURS} hours for one day — correct the hours that are there instead.`,
        hoursAlreadyOnDay: already,
      }, 409);
    }

    /*
     * THE SPLIT, WHEN ONE DAY WENT TO MORE THAN ONE JOB.
     *
     * Eric: *"if they need to split time on muliple job on a single day that
     * can do that to"*. Taken on the way IN, so a split day is one write — a
     * grid that creates the day and then patches it is two ways for a day to
     * end up half-written. Same cleaning, same sum check and same "only a job
     * you are on" rule as the allocations route, because it is the same
     * function.
     */
    let allocations: any[] = [];
    const askedSplit = (body as any)?.allocations;
    if (Array.isArray(askedSplit) && askedSplit.length) {
      const split = await cleanAllocations(c, employeeId, askedSplit, totalHours);
      if ("error" in split) {
        return c.json({ success: false, error: split.error, ...(split.figures || {}) }, split.status);
      }
      allocations = split.cleaned;
    } else if (workRequestId) {
      /*
       * `workOrderId` — the shape `punch-out` writes and the allocations route
       * validates. Named anything else, the hours would sit on the entry and
       * reach no job cost at all.
       */
      allocations = [{
        workOrderId: workRequestId,
        workOrderTitle: job ? workRequestTitle(job) : "",
        hours: totalHours,
        note: "Entered by hand with the shift.",
      }];
    }

    const now = new Date().toISOString();
    const actor = String(c.get("actor")?.email || "").toLowerCase();
    const entry = {
      id: `ENTRY-${employeeId}-${punchIn.getTime()}`,
      employeeId,
      employeeName: employee.name,
      punchIn: punchIn.toISOString(),
      /* Null on an hours-only day, and read as "no clock times" rather than
         "still on the clock" by everything that shows a shift. */
      punchOut: punchOut ? punchOut.toISOString() : null,
      totalHours,
      breakMinutes,
      /* Whether this day is a number of hours or a pair of clock times. The
         flag is the record; nothing should infer it from a missing punchOut. */
      hoursOnly: wantsHoursOnly,
      status: "completed",
      /* Not flagged for review: nothing about it is a placeholder. Both ends
         were typed deliberately, or the hours were — which is the opposite of
         an auto-close, where the finish time is a guess. */
      needsReview: false,
      autoClosed: false,
      /* The part that must never be lost. */
      enteredManually: true,
      enteredBy: actor,
      enteredAt: now,
      /* And whether the person claiming the hours is the person who worked
         them. Payroll reads it on the way to approving the hours. */
      enteredBySelf: selfEntered,
      crossedMidnight,
      workRequestId: workRequestId || null,
      allocations,
      notes: [
        note,
        `Entered by hand by ${actor || (selfEntered ? "the employee" : "an administrator")}.`,
      ].filter(Boolean).join(" — "),
      /* Straight into the payroll queue; approving it is still its own act. */
      submittedToPayroll: true,
      submittedAt: now,
      payrollStatus: "submitted",
      approved: false,
      createdAt: now,
      updatedAt: now,
    };

    await kv.set(`time_entry_history:${employeeId}:${dateKey}:${entry.id}`, entry);
    /* Same as the allocations route: the day is saved, so a quoted job these
       hours landed on becomes a live job. */
    await promoteQuotedJobs(c, entry.allocations || []);
    console.log(
      `[time] ${actor} entered ${totalHours}h by hand for ${employee.name || employeeId} on ${dateKey}`
      + `${workRequestId ? ` against ${workRequestId}` : ""}`,
    );

    return c.json({ success: true, entry }, 201);
  } catch (error: any) {
    console.log("[time] manual entry failed:", error?.message || error);
    return c.json({ success: false, error: error?.message || "Could not add that day." }, 500);
  }
});

timeTrackingRouter.post("/entries/:id/submit", async (c) => {
  try {
    const entryId = c.req.param("id");
    const allEntries = oneRowPerEntry(((await kv.getByPrefix("time_entry_history:")) as any[]) || []);
    const entry = allEntries.find((e: any) => e?.id === entryId);
    if (!entry) return c.json({ success: false, error: "Time entry not found" }, 404);

    const denial = requireEmployeeAccess(c, entry.employeeId);
    if (denial) return denial;

    if (entry.status !== "completed") {
      return c.json({ success: false, error: "Punch out before sending this shift to payroll." }, 400);
    }
    if (entry.approved) {
      return c.json({ success: false, error: "Payroll has already approved this shift." }, 409);
    }
    // An auto-closed shift carries a placeholder finish time, not a measured
    // one. Paying it would pay a guess, so it is refused until somebody has
    // replaced the end time with what actually happened.
    if (blockedFromPayroll(entry)) {
      return c.json({ success: false, error: reviewReason(entry), needsReview: true }, 400);
    }

    const total = Math.round(Number(entry.totalHours || 0) * 100) / 100;
    /* The ROWS, for "nothing is assigned at all" below; the SUM comes from
       `allocatedOf`, which is the figure that has to agree everywhere. */
    const allocations = Array.isArray(entry.allocations) ? entry.allocations : [];
    const allocated = allocatedOf(entry);
    const remaining = Math.round((total - allocated) * 100) / 100;

    if (Math.abs(remaining) > 0.01) {
      return c.json({
        success: false,
        error: remaining > 0
          ? `${remaining}h of the ${total}h worked are not assigned to a work order yet.`
          : `${Math.abs(remaining)}h more than the ${total}h worked have been assigned.`,
        totalHours: total, allocatedHours: allocated, unallocatedHours: remaining,
      }, 400);
    }
    if (total > 0 && allocations.length === 0) {
      return c.json({ success: false, error: `None of the ${total}h worked are assigned to a work order yet.` }, 400);
    }

    const now = new Date().toISOString();
    const updated = { ...entry, submittedToPayroll: true, submittedAt: now, payrollStatus: "submitted" };
    await kv.set(await historyKeyFor(entry), updated);

    return c.json({ success: true, entry: updated, totalHours: total, allocatedHours: allocated });
  } catch (error) {
    console.error("Error submitting entry to payroll:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * Set the real finish time on a shift that was closed automatically.
 *
 * This is the only way out of `needsReview`, and it has to exist — without it
 * an auto-closed shift is unpayable forever, which would make the backstop a
 * worse outcome for the employee than the forgotten punch-out it was catching.
 *
 * Admin only. The person whose hours these are cannot be the one who decides
 * what they were, because the number decides their own pay and what a customer
 * is invoiced. They can say what happened; a supervisor records it.
 *
 * The corrected time is checked against the shift rather than accepted: it must
 * be after the punch-in and no more than the auto-close threshold after it. A
 * mistyped date would otherwise put a three-day shift on the payroll report,
 * which is the exact failure this whole mechanism exists to prevent.
 */
timeTrackingRouter.post("/entries/:id/finish-time", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const entryId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const punchOut = String(body?.punchOut || "");

    const allEntries = oneRowPerEntry(((await kv.getByPrefix("time_entry_history:")) as any[]) || []);
    const entry = allEntries.find((e: any) => e?.id === entryId);
    if (!entry) return c.json({ success: false, error: "Time entry not found" }, 404);
    if (entry.approved) {
      return c.json({ success: false, error: "Payroll has already approved this shift." }, 409);
    }

    const finish = Date.parse(punchOut);
    const start = Date.parse(entry.punchIn);
    if (!Number.isFinite(finish)) {
      return c.json({ success: false, error: "A finish time is required." }, 400);
    }
    if (!Number.isFinite(start)) {
      return c.json({ success: false, error: "This shift has no usable start time." }, 400);
    }
    if (finish <= start) {
      return c.json({ success: false, error: "The finish time has to be after the start of the shift." }, 400);
    }
    const hoursOnClock = (finish - start) / 3_600_000;
    if (hoursOnClock > AUTO_CLOSE_AFTER_HOURS) {
      return c.json({
        success: false,
        error: `That is ${Math.round(hoursOnClock)} hours on the clock. A single shift cannot run longer than `
          + `${AUTO_CLOSE_AFTER_HOURS} hours — check the date.`,
      }, 400);
    }

    const totalHours = Math.round(
      (hoursOnClock - Math.max(0, Number(entry.breakMinutes || 0)) / 60) * 100,
    ) / 100;
    if (totalHours <= 0) {
      return c.json({ success: false, error: "The break recorded is longer than the shift." }, 400);
    }

    const now = new Date().toISOString();
    const updated = {
      ...entry,
      punchOut: new Date(finish).toISOString(),
      totalHours,
      needsReview: false,
      reviewedAt: now,
      reviewedBy: String(c.get("actor")?.id || ""),
      // The allocation split was made against the placeholder hours, so it no
      // longer reconciles. Submit will refuse until it is redone against the
      // real number, which is the correct outcome — the split has to be
      // reconsidered, not rescaled by us on somebody's behalf.
      ...(entry.submittedToPayroll ? { submittedToPayroll: false, payrollStatus: "withdrawn", withdrawnAt: now } : {}),
    };
    await kv.set(await historyKeyFor(entry), updated);

    const allocated = allocatedOf(updated);

    return c.json({
      success: true,
      entry: updated,
      totalHours,
      allocatedHours: allocated,
      unallocatedHours: Math.round((totalHours - allocated) * 100) / 100,
    });
  } catch (error) {
    console.error("Error setting finish time:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * AN EMPLOYEE CORRECTING THEIR OWN CLOCK-IN.
 *
 * Eric, 2026-12-09: *"in the eymployee portal can you please allow a screnn
 * for the clock in's to be ajusted and tied to a job by the eymployee"*.
 *
 * Tying a shift to a job was already theirs to do — that is `/allocations`,
 * and the Timesheet tab has had the splitting editor all along. Moving the
 * TIMES was not: `/finish-time` and `/entries/manual` are both administrator
 * routes, so somebody who forgot to punch out was shown "tell your supervisor
 * when you actually finished and they will set it" on the one screen that
 * should have let them fix it.
 *
 * WHY THE CORRECTION GOES STRAIGHT IN
 *
 * Eric's call, asked and answered on the day: straight in, audited. Payroll
 * approval is already the gate that turns hours into money and it is untouched
 * here — an approved entry is frozen, and correcting one that was waiting in
 * the queue takes it back OUT of the queue so it has to be re-sent and
 * approved again. What must not happen is a correction nobody can see, so the
 * times as they stood go onto the record in `adjustments` with who changed
 * them, when, and why.
 *
 * THE HOURS SPLIT IS NOT RESCALED FOR ANYBODY
 *
 * The same reasoning as `/finish-time`: the split was made against the old
 * total, so after a correction it no longer reconciles and `submit` refuses
 * until it is redone. That is the right outcome rather than a nuisance —
 * rescaling somebody's billing on their behalf moves hours onto a customer's
 * job that nobody decided to put there.
 */
timeTrackingRouter.post("/entries/:id/times", async (c) => {
  try {
    const entryId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));

    const allEntries = oneRowPerEntry(((await kv.getByPrefix("time_entry_history:")) as any[]) || []);
    const entry = allEntries.find((e: any) => e?.id === entryId);
    if (!entry) return c.json({ success: false, error: "Time entry not found" }, 404);

    const denial = requireEmployeeAccess(c, entry.employeeId);
    if (denial) return denial;

    if (entry.approved) {
      return c.json({
        success: false,
        error: "Payroll has approved this shift, so its times can no longer be changed. Ask the office.",
      }, 409);
    }
    if (entry.status !== "completed") {
      return c.json({
        success: false,
        error: "Punch out before correcting the times — the shift is still running.",
      }, 400);
    }

    const employeeId = String(entry.employeeId || "");
    /* The date defaults to the day the shift is already on, so correcting a
       forgotten punch-out does not mean retyping the date as well. */
    const date = String((body as any)?.date || "").trim() || localDayStamp(new Date(entry.punchIn));
    const start = String((body as any)?.start || "").trim();
    const finish = String((body as any)?.finish || "").trim();
    const breakMinutes = Math.max(
      0,
      Math.min(600, Number((body as any)?.breakMinutes ?? entry.breakMinutes) || 0),
    );
    const reason = String((body as any)?.reason || "").slice(0, 300);

    /*
     * A DAY ENTERED AS HOURS IS CORRECTED AS HOURS.
     *
     * Otherwise an hours-only day would be uncorrectable — there is no delete
     * route for a shift, and the only editor took a start and a finish, so
     * typing "8" when you meant "6" would have been permanent. Records stay
     * correctable; agreements are the things that lock.
     *
     * Clock times given on an hours-only day deliberately CONVERT it: somebody
     * who remembers they worked 07:00–15:30 is giving a better record than the
     * number they typed, so the flag clears with it.
     */
    const askedHours = (body as any)?.hours;
    const wantsHoursOnly = !start && !finish
      && askedHours !== undefined && askedHours !== null && String(askedHours).trim() !== "";

    let punchIn: Date;
    let punchOut: Date | null;
    let totalHours: number;
    let crossedMidnight = false;

    if (wantsHoursOnly) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return c.json({ success: false, error: "A date is required, as YYYY-MM-DD." }, 400);
      }
      const hours = Math.round(Number(String(askedHours).trim()) * 100) / 100;
      if (!Number.isFinite(hours) || hours <= 0) {
        return c.json({ success: false, error: "How many hours?" }, 400);
      }
      if (hours > AUTO_CLOSE_AFTER_HOURS) {
        return c.json({
          success: false,
          error: `${hours} hours in one day is more than ${AUTO_CLOSE_AFTER_HOURS} — that has to go in as separate days.`,
        }, 400);
      }
      if (date > localDayStamp()) {
        return c.json({ success: false, error: "That day has not happened yet." }, 400);
      }
      punchIn = new Date(`${date}T12:00:00`);
      if (Number.isNaN(punchIn.getTime())) {
        return c.json({ success: false, error: "That date did not read as a real date." }, 400);
      }
      punchOut = null;
      totalHours = hours;
    } else {
      const shift = readShiftWindow(date, start, finish, breakMinutes);
      if ("error" in shift) {
        return c.json({ success: false, error: shift.error }, 400);
      }
      punchIn = shift.punchIn;
      punchOut = shift.punchOut;
      totalHours = shift.totalHours;
      crossedMidnight = shift.crossedMidnight;
    }

    /* Clock times still cannot cover minutes another shift already covers, and
       the day as a whole still cannot exceed the ceiling — this shift's own
       hours excluded from the count, or it would always clash with itself. */
    if (punchOut) {
      const clash = await overlappingShift(employeeId, punchIn, punchOut, entryId);
      if (clash) {
        return c.json({
          success: false,
          error: "Those hours overlap another shift on this timesheet. Correct that one instead.",
          clashesWith: clash.id,
        }, 409);
      }
    }
    const already = await hoursAlreadyOnDay(employeeId, localDayStamp(punchIn), entryId);
    if (Math.round((already + totalHours) * 100) / 100 > AUTO_CLOSE_AFTER_HOURS) {
      return c.json({
        success: false,
        error: `That day already has ${already}h on it from other shifts. ${totalHours}h here would put it `
          + `over ${AUTO_CLOSE_AFTER_HOURS} hours for one day.`,
        hoursAlreadyOnDay: already,
      }, 409);
    }

    const now = new Date().toISOString();
    const actor = c.get("actor");
    const by = String(actor?.email || actor?.id || "");
    /*
     * What it used to say, kept. Capped at twenty so a shift corrected over and
     * over does not grow without end — the recent ones are what anybody reads,
     * and the hours themselves are whatever the last correction set.
     */
    const adjustments = [
      ...(Array.isArray(entry.adjustments) ? entry.adjustments : []),
      {
        at: now,
        by,
        bySelf: !c.get("admin"),
        reason,
        was: {
          punchIn: entry.punchIn || null,
          punchOut: entry.punchOut || null,
          breakMinutes: Number(entry.breakMinutes || 0),
          totalHours: Number(entry.totalHours || 0),
        },
        became: {
          punchIn: punchIn.toISOString(),
          punchOut: punchOut ? punchOut.toISOString() : null,
          breakMinutes,
          totalHours,
        },
      },
    ].slice(-20);

    const updated = {
      ...entry,
      punchIn: punchIn.toISOString(),
      punchOut: punchOut ? punchOut.toISOString() : null,
      breakMinutes,
      totalHours,
      crossedMidnight,
      /* Set either way, so a day corrected from hours into real clock times
         stops being an hours-only day and starts printing them. */
      hoursOnly: wantsHoursOnly,
      /* The placeholder finish time is gone, whoever replaced it. `autoClosed`
         stays as it was — it is a fact about how the shift ended, not a state
         waiting to be cleared. */
      needsReview: false,
      reviewedAt: now,
      reviewedBy: String(actor?.id || ""),
      adjustments,
      updatedAt: now,
      /* Changing the hours withdraws them from payroll, for the same reason
         changing the split does: payroll must not be holding a submission for
         approval while the hours behind it move. */
      ...(entry.submittedToPayroll
        ? { submittedToPayroll: false, payrollStatus: "withdrawn", withdrawnAt: now }
        : {}),
    };

    /*
     * A shift moved onto a different day has to move key as well. The history
     * key carries the local day of the punch-in, and the overlap check reads
     * by that day — a row left under the old date is a row the check cannot
     * see, which is how the same hours end up on a timesheet twice. The new
     * row is written before the old one is removed, so a failure in between
     * leaves a duplicate that `oneRowPerEntry` counts once, rather than losing
     * somebody's hours.
     */
    const oldKey = await historyKeyFor(entry);
    const newKey = `time_entry_history:${employeeId}:${localDayStamp(punchIn)}:${entry.id}`;
    await kv.set(newKey, updated);
    if (oldKey !== newKey) await kv.del(oldKey);

    const allocated = allocatedOf(updated);
    const unallocated = Math.round((totalHours - allocated) * 100) / 100;

    console.log(
      `[time] ${by} corrected ${entry.id} to ${totalHours}h${reason ? ` — ${reason}` : ""}`,
    );

    return c.json({
      success: true,
      entry: updated,
      totalHours,
      allocatedHours: allocated,
      unallocatedHours: unallocated,
      /* What the screen says next: the split was built on the old total. */
      splitNeedsRedoing: allocated > 0 && Math.abs(unallocated) > 0.01,
    });
  } catch (error) {
    console.error("Error correcting shift times:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

timeTrackingRouter.post("/entries/:id/approve", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const entryId = c.req.param("id");

    // Find entry across all employee histories
    const allEntries = oneRowPerEntry(await kv.getByPrefix("time_entry_history:"));
    const entry = allEntries.find((e: any) => e.id === entryId);

    if (!entry) {
      return c.json({ success: false, error: "Time entry not found" }, 404);
    }

    /* What approval means lives in `approveOneEntry`, which the fortnight
       route below calls for every shift in a period. The refusal it carries is
       the same refusal as submit — approval is reachable directly from the
       payroll screen, so a flagged entry that never went through submit could
       otherwise be approved straight past it. */
    const result = await approveOneEntry(entry);
    if (!result.ok) {
      return c.json({ success: false, error: result.error, needsReview: result.needsReview }, 400);
    }

    console.log(`✅ Time entry ${entryId} approved for payroll`);

    return c.json({ success: true, entry: result.entry });
  } catch (error) {
    console.error("Error approving time entry:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * -- THE FORTNIGHT ----------------------------------------------------------
 *
 * Eric, 2026-12-12: *"add bi weekly approvales"* -- asked right after *"do i
 * or the admin see the timesheets before submitting them for payment?"*
 *
 * Approval was one shift at a time. A fortnight of five people is about
 * seventy clicks, and nothing anywhere said "this period is done". Everything
 * else was already bi-weekly: salary divides by 26, and the payroll run spans
 * fourteen days.
 *
 * TWO ROUTES, AND THE ORDER MATTERS. `GET` is what Eric reads before
 * deciding; `POST` is the decision. Both are built from the same gather, so
 * the screen cannot show one fortnight while the approval takes another.
 *
 * WHAT A PERIOD APPROVAL TAKES -- everything payable in it, whether or not the
 * employee pressed *Send to payroll*. Eric's choice, 2026-12-12: nobody goes
 * unpaid for forgetting to submit. The same as the single-shift button has
 * always allowed.
 *
 * WHAT IT REFUSES -- the WHOLE period, while any shift in it is flagged for
 * review or carries hours on no job. Not some of it: a fortnight half
 * approved is a payment run nobody can reason about, and the shortfall turns
 * up in a payslip rather than on this screen. The refusal names the person
 * and the day, so there is something to go and fix.
 */

/**
 * WHAT A SHIFT'S HOURS WENT TO.
 *
 * Eric, 2026-12-13: *"the time should also break down per person so i can see
 * and approve"*. A row saying `16h · 2 shifts` is not something anybody can
 * approve: it does not say which days, and it does not say which jobs.
 *
 * The title comes off the ALLOCATION, which `cleanAllocations` stamped with
 * `workOrderTitle` when the split was made. That is deliberate — it is what
 * the job was called when the hours were booked, and a job renamed since
 * should not silently rewrite what Eric approved. The customer is resolved
 * from the current records, because that is a fact about the job rather than
 * about the booking.
 *
 * HOURS ON NO JOB GET A LINE OF THEIR OWN rather than being left for the
 * reader to work out by subtraction. "14h, of which 6h on no job" is the
 * thing to see before approving; a total that quietly disagrees with the job
 * lines under it is how an unsplit day gets paid.
 */
function jobLinesFor(entry: any, customerById: Map<string, string>): any[] {
  const rows = Array.isArray(entry?.allocations) ? entry.allocations : [];
  const lines = rows
    .filter((a: any) => Number(a?.hours) > 0)
    .map((a: any) => {
      const jobId = String(a?.workOrderId || "");
      return {
        jobId,
        title: String(a?.workOrderTitle || "").trim() || "Work order",
        customer: customerById.get(jobId) || "",
        hours: Math.round((Number(a.hours) || 0) * 100) / 100,
        note: String(a?.note || ""),
      };
    });

  const unassigned = unallocatedOf(entry);
  if (unassigned > 0.01) {
    lines.push({ jobId: "", title: "Not on a job yet", customer: "", hours: unassigned, unassigned: true });
  }
  return lines;
}

/** Every entry whose shift falls inside this period, counted once each. */
async function entriesInPayPeriod(period: PayPeriod): Promise<any[]> {
  const all = oneRowPerEntry((await kv.getByPrefix("time_entry_history:")) || []);
  return all.filter((e: any) => {
    const when = shiftWhen(e);
    return when ? isInPayPeriod(when, period.startKey) : false;
  });
}

/**
 * The period as a screen needs it: who worked, how much, and what is in the
 * way of approving it.
 *
 * `blockers` is the part worth looking at. A shift is in it because payroll
 * must not take it yet -- flagged for review, or carrying hours that are on no
 * job. Both are recoverable, both have a screen that fixes them, and neither
 * is visible from a total.
 */
function summarisePayPeriod(period: PayPeriod, entries: any[], customerById: Map<string, string> = new Map()) {
  const byEmployee = new Map<string, any>();
  const blockers: any[] = [];

  for (const e of entries) {
    const id = String(e?.employeeId || "");
    const name = String(e?.employeeName || "").trim() || "(no name on the shift)";
    if (!byEmployee.has(id)) {
      byEmployee.set(id, {
        employeeId: id,
        employeeName: name,
        totalHours: 0,
        /* The fortnight is what gets paid; the week is what hours are judged
           by — overtime is a weekly question, not a fortnightly one. */
        weekOneHours: 0,
        weekTwoHours: 0,
        approvedHours: 0,
        payableHours: 0,
        heldHours: 0,
        unallocatedHours: 0,
        shifts: [],
      });
    }
    const row = byEmployee.get(id);
    const hours = Number(e?.totalHours) || 0;
    const unallocated = unallocatedOf(e);
    const held = blockedFromPayroll(e);
    const when = shiftWhen(e);
    const day = when ? localDay(when) : "";

    row.totalHours = Math.round((row.totalHours + hours) * 100) / 100;
    const week = when ? payPeriodWeekOf(period, when) : 0;
    if (week === 1) row.weekOneHours = Math.round((row.weekOneHours + hours) * 100) / 100;
    if (week === 2) row.weekTwoHours = Math.round((row.weekTwoHours + hours) * 100) / 100;
    if (e?.approved) row.approvedHours = Math.round((row.approvedHours + hours) * 100) / 100;

    if (held) {
      row.heldHours = Math.round((row.heldHours + hours) * 100) / 100;
      blockers.push({ id: e.id, employeeId: id, employeeName: name, day, hours, reason: reviewReason(e) });
    } else {
      if (!e?.approved) row.payableHours = Math.round((row.payableHours + hours) * 100) / 100;
      /* Only an unheld shift's split is worth complaining about. A held one is
         already named above, and saying it twice reads as two problems. */
      if (Math.abs(unallocated) > 0.01) {
        row.unallocatedHours = Math.round((row.unallocatedHours + unallocated) * 100) / 100;
        blockers.push({
          id: e.id,
          employeeId: id,
          employeeName: name,
          day,
          hours,
          reason: unallocated > 0
            ? unallocated + "h of this shift are not on a job yet."
            : "This shift is split across jobs for " + Math.abs(unallocated) + "h MORE than it is long.",
        });
      }
    }

    row.shifts.push({
      id: e.id,
      day,
      totalHours: hours,
      allocatedHours: allocatedOf(e),
      unallocatedHours: unallocated,
      approved: Boolean(e?.approved),
      submittedToPayroll: Boolean(e?.submittedToPayroll),
      needsReview: held,
      /* The days and the jobs behind the number — see jobLinesFor. */
      jobs: jobLinesFor(e, customerById),
    });
  }

  /*
   * READY, PER PERSON.
   *
   * Eric, 2026-12-13: *"so i can see and approve"*. Approving one person at a
   * time needs the same answer the whole fortnight has — decided here, on the
   * server, so the button is disabled by what the approval route will actually
   * do rather than by the screen's guess at it.
   */
  for (const row of byEmployee.values()) {
    row.blockers = blockers.filter((b) => String(b.employeeId) === String(row.employeeId));
    row.readyToApprove = row.blockers.length === 0 && row.payableHours > 0;
  }

  const employees = [...byEmployee.values()].sort(
    (a, b) => String(a.employeeName).localeCompare(String(b.employeeName)),
  );
  const sum = (pick: (r: any) => number) =>
    Math.round(employees.reduce((t, r) => t + pick(r), 0) * 100) / 100;

  return {
    period: {
      startKey: period.startKey,
      endKey: period.endKey,
      label: payPeriodLabel(period),
      /* Both weeks, named, so the screen does not work out the dates itself. */
      weeks: payPeriodWeeks(period).map((w) => ({
        index: w.index, startKey: w.startKey, endKey: w.endKey,
      })),
      /* And the Friday it is paid on — the fortnight ends on a Sunday and is
         paid five days later. Eric, 2026-12-13: "pay was last friday". */
      payDayKey: localDay(payDayFor(period)),
      payDayLabel: payDayLabel(period),
      /* Set when a holiday moved it earlier, so the screen can say why rather
         than showing a Thursday with no explanation. */
      payDayMovedFrom: payDayMovedFrom(period),
      previousKey: shiftPayPeriod(period.start, -1).startKey,
      nextKey: shiftPayPeriod(period.start, 1).startKey,
    },
    employees,
    blockers: blockers.sort((a, b) => String(a.day).localeCompare(String(b.day))),
    totals: {
      employeeCount: employees.length,
      totalHours: sum((r) => r.totalHours),
      weekOneHours: sum((r) => r.weekOneHours),
      weekTwoHours: sum((r) => r.weekTwoHours),
      approvedHours: sum((r) => r.approvedHours),
      payableHours: sum((r) => r.payableHours),
      heldHours: sum((r) => r.heldHours),
      unallocatedHours: sum((r) => r.unallocatedHours),
    },
    /* Said plainly, so the screen does not have to work it out from four
       numbers and get it wrong. */
    readyToApprove: blockers.length === 0 && sum((r) => r.payableHours) > 0,
  };
}

/**
 * What a fortnight holds, before anybody approves it.
 *
 * `:start` may be ANY day in the period -- what comes back is the period that
 * day belongs to, carrying its own canonical `startKey`. A screen cannot
 * invent a boundary by asking for an odd date, which is the whole point of the
 * anchored arithmetic in `payPeriod.ts`.
 */
timeTrackingRouter.get("/pay-periods/:start", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const period = payPeriodOf(String(c.req.param("start") || ""));
    const entries = await entriesInPayPeriod(period);
    return c.json({ success: true, ...summarisePayPeriod(period, entries, await jobCustomers()) });
  } catch (error) {
    console.error("Error reading pay period:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * Approve the fortnight.
 *
 * Refuses the whole period while anything in it is held or unsplit, and says
 * which shifts those are. Otherwise every payable shift goes through
 * `approveOneEntry` -- the same function the single-shift button calls.
 *
 * NOT a transaction, because the store has none: each shift is its own write.
 * So the reply counts what actually happened rather than what was intended. A
 * shift that fails leaves the rest approved and is named in `failed`, and
 * approving the period again picks up only what is left -- an already-approved
 * shift is a no-op, not a second approval.
 */
timeTrackingRouter.post("/pay-periods/:start/approve", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const period = payPeriodOf(String(c.req.param("start") || ""));
    const entries = await entriesInPayPeriod(period);
    const customers = await jobCustomers();
    const summary = summarisePayPeriod(period, entries, customers);

    if (summary.blockers.length > 0) {
      return c.json({
        success: false,
        error: summary.blockers.length === 1
          ? "One shift in this fortnight is not ready for payroll."
          : summary.blockers.length + " shifts in this fortnight are not ready for payroll.",
        ...summary,
      }, 400);
    }

    const payable = entries.filter((e: any) => !e?.approved && !blockedFromPayroll(e));
    if (payable.length === 0) {
      return c.json({
        success: false,
        error: "There is nothing left to approve in this fortnight.",
        ...summary,
      }, 400);
    }

    let approved = 0;
    const failed: any[] = [];
    for (const entry of payable) {
      const result = await approveOneEntry(entry);
      if (result.ok) approved += 1;
      else failed.push({ id: entry.id, employeeName: entry.employeeName, reason: result.error });
    }

    const hours = Math.round(
      payable.reduce((t: number, e: any) => t + (Number(e?.totalHours) || 0), 0) * 100,
    ) / 100;
    console.log(
      "[time] pay period " + period.startKey + "-" + period.endKey
      + ": approved " + approved + " shift(s), " + hours + "h, "
      + summary.totals.employeeCount + " employee(s)"
      + (failed.length ? ", " + failed.length + " refused" : ""),
    );

    /* The money record for the fortnight, in the same act. Eric should not
       have to approve the hours and then separately tell the system that the
       fortnight he just approved was approved. */
    await markRunApproved(period, String(c.get("actor")?.email || ""));

    /* Re-read, so the screen is told what IS rather than what was asked for. */
    const after = summarisePayPeriod(period, await entriesInPayPeriod(period), customers);
    return c.json({
      success: failed.length === 0,
      approvedCount: approved,
      approvedHours: hours,
      failed,
      run: await kv.get(runKeyFor(period.startKey)).catch(() => null),
      ...after,
    }, failed.length === 0 ? 200 : 207);
  } catch (error) {
    console.error("Error approving pay period:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * APPROVE ONE PERSON'S FORTNIGHT.
 *
 * Eric, 2026-12-13: *"the time should also break down per person so i can see
 * and approve before a payroll screen"*.
 *
 * The same rule as the whole fortnight, scoped to a person: their WHOLE set is
 * refused while any shift of theirs is held or carries hours on no job, and
 * the refusal names the day. Nobody else's hours are touched either way.
 *
 * AND THE RUN FOLLOWS. Approving five people one at a time leaves the
 * fortnight just as approved as pressing the big button once, so when nothing
 * payable is left the run is marked approved here too. One rule, said once: a
 * fortnight is approved when nothing in it is waiting. `markRunApproved` is
 * forward-only, so a fortnight already paid is not disturbed by the last
 * straggler being approved.
 */
timeTrackingRouter.post("/pay-periods/:start/employees/:employeeId/approve", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const period = payPeriodOf(String(c.req.param("start") || ""));
    const employeeId = String(c.req.param("employeeId") || "").trim();
    if (!employeeId) return c.json({ success: false, error: "Which employee?" }, 400);

    const entries = await entriesInPayPeriod(period);
    const mine = entries.filter((e: any) => String(e?.employeeId || "") === employeeId);
    if (mine.length === 0) {
      return c.json({ success: false, error: "That person has no hours in this fortnight." }, 404);
    }

    const customers = await jobCustomers();
    const summary = summarisePayPeriod(period, entries, customers);
    const row = summary.employees.find((r: any) => String(r.employeeId) === employeeId);
    const name = String(row?.employeeName || mine[0]?.employeeName || "they");

    if ((row?.blockers?.length || 0) > 0) {
      return c.json({
        success: false,
        error: row.blockers.length === 1
          ? `One of ${name}'s shifts is not ready for payroll.`
          : `${row.blockers.length} of ${name}'s shifts are not ready for payroll.`,
        ...summary,
      }, 400);
    }

    const payable = mine.filter((e: any) => !e?.approved && !blockedFromPayroll(e));
    if (payable.length === 0) {
      return c.json({
        success: false,
        error: `There is nothing left to approve for ${name} in this fortnight.`,
        ...summary,
      }, 400);
    }

    let approved = 0;
    const failed: any[] = [];
    for (const entry of payable) {
      const result = await approveOneEntry(entry);
      if (result.ok) approved += 1;
      else failed.push({ id: entry.id, employeeName: entry.employeeName, reason: result.error });
    }

    const hours = Math.round(
      payable.reduce((t: number, e: any) => t + (Number(e?.totalHours) || 0), 0) * 100,
    ) / 100;
    console.log(
      `[time] pay period ${period.startKey}: approved ${approved} shift(s), ${hours}h for ${name}`
      + (failed.length ? `, ${failed.length} refused` : ""),
    );

    /* Re-read first: whether the fortnight is now clear is a question about
       what IS approved, not about what this request asked for. */
    const after = summarisePayPeriod(period, await entriesInPayPeriod(period), customers);
    if (after.totals.payableHours <= 0 && after.blockers.length === 0) {
      await markRunApproved(period, String(c.get("actor")?.email || ""));
    }

    return c.json({
      success: failed.length === 0,
      approvedCount: approved,
      approvedHours: hours,
      employeeId,
      employeeName: name,
      failed,
      run: await kv.get(runKeyFor(period.startKey)).catch(() => null),
      ...after,
    }, failed.length === 0 ? 200 : 207);
  } catch (error) {
    console.error("Error approving one employee's fortnight:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * THE JOBS ERIC MAY BOOK HOURS AGAINST.
 *
 * Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
 * attach hours too"*.
 *
 * Administrator only, and deliberately WIDER than `/my-work-orders`, which a
 * crew member reads. Eric narrowed that one on 2026-12-05 — *"scope it to
 * jobs assigned to me"* — after it showed eight work orders, seven of them
 * `pending` and belonging to nobody. The office reconciling a fortnight needs
 * every job; a technician punching in needs their own. Two audiences, two
 * lists, and this is the office's.
 *
 * `billableJobsFrom` decides what is in it. The pipeline records come in with
 * the id from their KEY as well as their body, because five of the thirteen
 * quoted jobs in production carry `workRequestId: null` while the key has had
 * the id all along.
 */
/** The pipeline records, with the id their KEY carries. */
async function pipelineRows(): Promise<{ keyId: string; item: any }[]> {
  const keys = (await kv.getKeysByPrefix("pipeline_").catch(() => [])) as string[];
  const rows = await Promise.all(
    keys.map(async (key) => ({
      keyId: key.slice("pipeline_".length),
      item: await kv.get(key).catch(() => null),
    })),
  );
  return rows.filter((row) => row.item);
}

/** Every job an administrator may book hours against, quoted ones included. */
async function billableJobs(): Promise<BillableJob[]> {
  return billableJobsFrom(await allWorkRequests(), await pipelineRows());
}

/**
 * Job id -> customer name, for naming the jobs a fortnight's hours went to.
 *
 * Built from the work requests AND the pipeline, because hours can sit against
 * a job that has since been finished (so it is out of `allWorkRequests`) or
 * one that only ever existed as a quote.
 */
async function jobCustomers(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const r of await allWorkRequests()) {
    const name = workRequestCustomer(r);
    if (r?.id && name) out.set(String(r.id), name);
  }
  for (const { keyId, item } of await pipelineRows()) {
    const id = String(item?.id || item?.workRequestId || keyId);
    const name = String(item?.customerName || "").trim();
    if (id && name && !out.has(id)) out.set(id, name);
  }
  return out;
}

timeTrackingRouter.get("/billable-jobs", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    return c.json({ success: true, jobs: await billableJobs() });
  } catch (error) {
    console.error("Error listing billable jobs:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * HOURS ON A QUOTED JOB MAKE IT A LIVE JOB.
 *
 * Eric, 2026-12-13: *"this should move them to billable and active"*.
 *
 * Called AFTER the allocation has been written, never before: a split that
 * the server went on to refuse must not leave a quote promoted to a job
 * behind it. Both allocation writers call it, and
 * `tests/billableJobs.test.ts` asserts that they both still do.
 *
 * Failures are logged and swallowed. The hours are already saved by this
 * point, and telling Eric his timesheet edit failed because a status did not
 * move would be a lie about the thing he actually did.
 */
async function promoteQuotedJobs(c: any, cleaned: any[]): Promise<void> {
  const ids = [...new Set((cleaned || []).map((a: any) => String(a?.workOrderId || "")).filter(Boolean))];
  if (ids.length === 0) return;
  try {
    const jobs = await billableJobs();
    const rows = await pipelineRows();
    const actor = String(c.get("actor")?.email || "");
    for (const id of ids) {
      const job = jobs.find((j) => j.id === id);
      /* Only a quoted one. An active job is already where this would put it,
         and `advanceJobToActive` would refuse it anyway. */
      if (!job || job.state !== "quoted") continue;
      const item = rows.find((r) => String(r.item?.id || r.item?.workRequestId || r.keyId) === id)?.item || null;
      const outcome = await activateJobFromHours(id, {
        record: workRequestFromQuotedJob(job, item, new Date().toISOString(), actor),
        actor,
      });
      if (outcome.moved || outcome.created) {
        console.log(
          `[time] ${id} (${job.title}) is active: hours were booked against a quoted job`
          + `${outcome.created ? ", and its job record was opened" : ""}`,
        );
      }
    }
  } catch (error) {
    console.error("Hours were saved but a quoted job was not activated:", error);
  }
}

/**
 * -- THE RUN -----------------------------------------------------------------
 *
 * The fortnight above decides which HOURS are agreed. A run is the money that
 * follows from them: one record per period, a status that only moves forward,
 * and a gross computed here from approved hours and the stored rates.
 *
 * It replaces `saveDual('hr_payroll', ...)` and the `SEED_PAYROLL` array the
 * screen fell back on, because Approve and Mark Paid used to call `setPayroll`
 * and nothing else -- the status of a payment run lived in whichever browser
 * pressed the button. Production holds that key as an empty array, so there is
 * nothing to carry over.
 */

/** The roster that actually holds pay rates. */
async function timeEmployees(): Promise<any[]> {
  return ((await kv.getByPrefix("time_employee:")) as any[]) || [];
}

/**
 * Build the run for a period from what is approved in it right now.
 *
 * Recomputed rather than incremented, so a correction to a shift that is later
 * re-approved cannot leave the run holding a number nothing adds up to.
 */
async function runForPeriod(period: PayPeriod, existing?: any): Promise<PayrollRunRecord> {
  /* Whole, because `buildRunLines` is what decides that only approved hours
     are paid for — one place, so no caller can forget. */
  const entries = await entriesInPayPeriod(period);
  const { lines, totalGross, employeeCount } = buildRunLines(await timeEmployees(), entries);
  return {
    ...(existing || {}),
    periodStart: period.startKey,
    periodEnd: period.endKey,
    status: (existing?.status as PayrollRunStatus) || "draft",
    totalGross,
    employeeCount,
    lines,
    createdAt: existing?.createdAt || new Date().toISOString(),
  };
}

/**
 * Mark the period's run approved, as part of approving the fortnight.
 *
 * The run is created here if nobody pressed "new run" first -- the approval is
 * the thing that matters, and making Eric create a record before he is allowed
 * to approve one would be a step that exists only to satisfy the data model.
 *
 * Never moves a run BACKWARDS: a period that was already paid stays paid. A
 * failure is logged and swallowed, because the hours are already approved by
 * the time this runs and refusing the whole request would tell Eric his
 * approval failed when it did not.
 */
async function markRunApproved(period: PayPeriod, actorEmail: string): Promise<void> {
  try {
    const key = runKeyFor(period.startKey);
    const existing = await kv.get(key).catch(() => null);
    if (existing && !canAdvance(existing.status, "approved")) return;
    const run = await runForPeriod(period, existing);
    await kv.set(key, {
      ...run,
      status: "approved",
      approvedAt: new Date().toISOString(),
      lastMovedBy: actorEmail || null,
    });
  } catch (error) {
    console.error(`[time] pay period ${period.startKey}: hours approved but the run was not written`, error);
  }
}

/** The recent runs, newest first. */
timeTrackingRouter.get("/payroll-runs", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const rows = ((await kv.getByPrefix("payroll_run:")) as any[]) || [];
    const runs = rows
      .filter(Boolean)
      .sort((a, b) => String(b?.periodStart || "").localeCompare(String(a?.periodStart || "")))
      .slice(0, 26);
    return c.json({ success: true, runs, stages: PAYROLL_STAGES });
  } catch (error) {
    console.error("Error listing payroll runs:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/**
 * Create the period's run, or move its status one rung.
 *
 * With no `status` in the body this is "show me the run for this fortnight",
 * created as a draft from what is approved. With one, it is a move -- and the
 * move is refused unless it is exactly one rung forward, so a stale screen
 * cannot drag a paid run back to draft and `draft -> paid` cannot skip the
 * approval that is the whole point.
 */
timeTrackingRouter.post("/payroll-runs/:start", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const period = payPeriodOf(String(c.req.param("start") || ""));
    const key = runKeyFor(period.startKey);
    const existing = await kv.get(key).catch(() => null);
    const body = await c.req.json().catch(() => ({}));
    const wanted = body?.status;

    if (wanted === undefined || wanted === null || wanted === "") {
      const run = await runForPeriod(period, existing);
      await kv.set(key, run);
      return c.json({ success: true, run, created: !existing });
    }

    if (!isRunStatus(wanted)) {
      return c.json({ success: false, error: `"${wanted}" is not a payroll run status.` }, 400);
    }
    if (!existing) {
      return c.json({
        success: false,
        error: "There is no run for this fortnight yet. Create it before moving it.",
      }, 404);
    }
    if (!canAdvance(existing.status, wanted)) {
      return c.json({
        success: false,
        error: `This run is ${existing.status}. It can only move forward, one step at a time —`
          + ` ${PAYROLL_STAGES.join(" then ")}.`,
      }, 409);
    }

    /* Recomputed on the way to `approved`, so the recorded gross is what was
       actually approved rather than what the fortnight looked like earlier.
       On the way to `paid` the figures are left exactly as approved: what was
       paid is what was agreed, not a fresh calculation. */
    const base = wanted === "approved" ? await runForPeriod(period, existing) : { ...existing };
    const actor = String(c.get("actor")?.email || "");
    const moved = {
      ...base,
      status: wanted,
      ...(wanted === "approved" ? { approvedAt: new Date().toISOString() } : {}),
      ...(wanted === "paid" ? { paidAt: new Date().toISOString() } : {}),
      lastMovedBy: actor || null,
    };
    await kv.set(key, moved);
    console.log(
      `[time] payroll run ${period.startKey}: ${existing.status} -> ${wanted}`
      + ` ($${moved.totalGross}, ${moved.employeeCount} on it) by ${actor || "unknown"}`,
    );
    return c.json({ success: true, run: moved });
  } catch (error) {
    console.error("Error moving payroll run:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Get payroll report
timeTrackingRouter.get("/payroll-report", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const startDate = c.req.query("startDate");
    const endDate = c.req.query("endDate");
    
    if (!startDate || !endDate) {
      return c.json({ 
        success: false, 
        error: "Start date and end date are required" 
      }, 400);
    }
    
    // Get all entries in date range, counted once each — see oneRowPerEntry.
    const allEntries = oneRowPerEntry(await kv.getByPrefix("time_entry_history:"));
    const start = new Date(startDate).getTime();
    const end = new Date(endDate).getTime();
    
    const entriesInRange = allEntries.filter((entry: any) => {
      const entryTime = new Date(entry.punchIn).getTime();
      return entryTime >= start && entryTime <= end;
    });
    
    // Get all employees
    const employees = await kv.getByPrefix("time_employee:");
    
    // Calculate payroll by employee
    const payrollByEmployee = employees.map((emp: any) => {
      const employeeEntries = entriesInRange.filter((e: any) =>
        e.employeeId === emp.id
      );

      // An auto-closed shift carries a placeholder finish time. Its hours are
      // held out of the totals rather than paid, and counted separately so the
      // shift is visibly waiting on somebody instead of quietly missing.
      const held = employeeEntries.filter((e: any) => blockedFromPayroll(e));
      const payable = employeeEntries.filter((e: any) => !blockedFromPayroll(e));

      const totalHours = payable.reduce((sum: number, e: any) =>
        sum + (e.totalHours || 0), 0
      );

      const grossPay = totalHours * (emp.payRate || 0);

      return {
        employeeId: emp.id,
        employeeName: emp.name,
        role: emp.role,
        department: emp.department,
        payRate: emp.payRate,
        totalHours: Math.round(totalHours * 100) / 100,
        grossPay: Math.round(grossPay * 100) / 100,
        entries: payable.length,
        approvedEntries: payable.filter((e: any) => e.approved).length,
        heldForReview: held.length,
        heldEntries: held.map((e: any) => ({ id: e.id, punchIn: e.punchIn, reason: reviewReason(e) })),
      };
    });
    
    /**
     * W-2 AND 1099, TOLD APART.
     *
     * Eric, 2026-12-03: "hr keeps track of 1099 eymployees" — "as well".
     *
     * This report computed gross per person and never read `workerType`, so a
     * contractor and an employee came out of it indistinguishable and there was
     * nothing to total at year end. `workerType` lives on the HR ROSTER, not
     * on the `time_employee:` record read above — Codey Parsons is w9 on the
     * roster and his timesheet row carries no worker type at all — so the
     * roster is joined in here.
     *
     * The split TAKES the figures computed above rather than recomputing them.
     * There is one gross-pay calculation in this system and it is the one a few
     * lines up; a second would be two answers to "what were they paid".
     *
     * A worker the roster does not classify is counted in NEITHER total and
     * named, because defaulting them to W-2 would quietly drop a contractor out
     * of the 1099 list. See the note in contractorPay.ts.
     *
     * Best effort: the roster read failing must not fail payroll. Without it
     * everybody reads as unclassified, which is visibly incomplete rather than
     * silently wrong.
     */
    let byWorkerType: any = null;
    try {
      const rosterRows = ((await kv.getByPrefix("hr_employees_").catch(() => [])) as any[] || [])
        .flatMap((r: any) => (Array.isArray(r) ? r : [r]))
        .filter(Boolean);
      const split = splitByWorkerType(payrollByEmployee, rosterRows, employees);
      byWorkerType = {
        contractorGross: split.contractorGross,
        employeeGross: split.employeeGross,
        unclassifiedGross: split.unclassifiedGross,
        contractors: split.contractors,
        unclassified: split.unclassified,
        needing1099: split.needing1099,
        note: contractorNote(split),
      };
    } catch (err: any) {
      console.log("[payroll] could not split by worker type:", err?.message || err);
    }

    // Calculate totals
    const totals = {
      totalHours: payrollByEmployee.reduce((sum, e) => sum + e.totalHours, 0),
      totalGrossPay: payrollByEmployee.reduce((sum, e) => sum + e.grossPay, 0),
      totalEmployees: payrollByEmployee.length,
      totalEntries: entriesInRange.length,
      // Named at the top of the report, so a run that is short by a day's
      // labour says why rather than just being short.
      heldForReview: payrollByEmployee.reduce((sum, e) => sum + e.heldForReview, 0),
    };
    
    return c.json({
      success: true,
      startDate,
      endDate,
      payrollByEmployee,
      totals,
      /*
       * The W-2 / 1099 split, and null when the roster could not be read — so
       * a screen can tell "no contractors" from "we could not find out",
       * rather than drawing a zero for both.
       */
      byWorkerType,
    });
  } catch (error) {
    console.error("Error generating payroll report:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Reset daily/weekly hours (run via cron)
timeTrackingRouter.post("/reset-hours", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const resetType = c.req.query("type"); // 'daily' | 'weekly'
    
    const employees = await kv.getByPrefix("time_employee:");
    
    for (const employee of employees) {
      if (resetType === 'daily') {
        employee.hoursToday = 0;
      } else if (resetType === 'weekly') {
        employee.hoursWeek = 0;
      }
      employee.updatedAt = new Date().toISOString();
      
      await kv.set(`time_employee:${employee.id}`, employee);
    }
    
    console.log(`✅ Reset ${resetType} hours for ${employees.length} employees`);
    
    return c.json({
      success: true,
      message: `Reset ${resetType} hours for ${employees.length} employees`
    });
  } catch (error) {
    console.error("Error resetting hours:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Aggregate real logged hours per employee (by name) for the current week and
// pay period. Consumed by the HR hub so employee hours reflect actual timesheets
// instead of static seed values.
timeTrackingRouter.get("/hours-summary", async (c) => {
  try {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const periodAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

    let entries = oneRowPerEntry((await kv.getByPrefix("time_entry_history:")) || []);
    // A field employee only receives their own aggregate; HR/admin receives the full summary.
    if (!c.get("admin")) entries = entries.filter((entry: any) => String(entry?.employeeId || "") === String(c.get("actor")?.id || ""));
    // name -> { week, period, held }
    const byName: Record<string, { hoursThisWeek: number; hoursThisPeriod: number; hoursHeld: number }> = {};
    // The individual shifts behind `hoursHeld`, so the payroll screen can put a
    // name and a date in front of somebody instead of an unexplained shortfall.
    const held: any[] = [];

    for (const e of entries) {
      const name = String(e?.employeeName || "").trim();
      if (!name) continue;
      const when = shiftWhen(e);
      if (!when) continue;
      const hrs = Number(e?.totalHours) || 0;
      if (!byName[name]) byName[name] = { hoursThisWeek: 0, hoursThisPeriod: 0, hoursHeld: 0 };

      // This is the number HR multiplies by a pay rate. A shift that was closed
      // automatically carries a placeholder finish time, so its hours are held
      // out of it rather than paid — and surfaced, not silently dropped.
      if (blockedFromPayroll(e)) {
        byName[name].hoursHeld += hrs;
        held.push({
          id: e.id,
          employeeId: e.employeeId,
          employeeName: name,
          punchIn: e.punchIn,
          punchOut: e.punchOut,
          totalHours: hrs,
          autoClosed: Boolean(e.autoClosed),
          reason: reviewReason(e),
        });
        continue;
      }

      if (when >= periodAgo) byName[name].hoursThisPeriod += hrs;
      if (when >= weekAgo) byName[name].hoursThisWeek += hrs;
    }

    // Round to 2 decimals.
    for (const k of Object.keys(byName)) {
      byName[k].hoursThisWeek = Math.round(byName[k].hoursThisWeek * 100) / 100;
      byName[k].hoursThisPeriod = Math.round(byName[k].hoursThisPeriod * 100) / 100;
      byName[k].hoursHeld = Math.round(byName[k].hoursHeld * 100) / 100;
    }

    held.sort((a, b) => String(b.punchIn || "").localeCompare(String(a.punchIn || "")));
    return c.json({ success: true, summary: byName, held });
  } catch (error) {
    console.error("Error building hours summary:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ── A held shift to look at ───────────────────────────────────────────────────
//
// The auto-close path only fires on a shift somebody genuinely left running for
// sixteen hours, which is not something you can sit and wait for. This plants
// one so the payroll screen can be seen doing its job, and takes it away again.
//
// It is deliberately harmless. The planted entry is `needsReview`, so by
// construction its hours are held out of every payroll figure — the demo cannot
// inflate anybody's pay even while it is sitting there. It is filed under a
// name that matches no employee record, so no real person's hours move. And it
// carries `demo: true` with a fixed id prefix, so the clean-up can only ever
// delete what this route created.
//
// Admin only. It writes to the same store payroll reads from, and a route that
// invents timesheet entries is not one to leave open to a portal login.

const DEMO_SHIFT_PREFIX = "DEMO-HELD-";
const DEMO_SHIFT_NAME = "Demo Crew (test shift)";

timeTrackingRouter.post("/dev/demo-held-shift", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const actorId = String(c.get("actor")?.id || "");
    // Yesterday morning, so it reads as a shift somebody walked away from
    // rather than one still in progress.
    const punchIn = new Date(Date.now() - 30 * 3_600_000);
    punchIn.setHours(7, 0, 0, 0);
    const punchInIso = punchIn.toISOString();

    const id = `${DEMO_SHIFT_PREFIX}${punchIn.getTime()}`;
    const employeeId = `demo-employee-${actorId}`;
    const entry = {
      id,
      demo: true,
      employeeId,
      employeeName: DEMO_SHIFT_NAME,
      punchIn: punchInIso,
      punchOut: autoClosePunchOut(punchInIso),
      totalHours: AUTO_CLOSE_AFTER_HOURS,
      breakMinutes: 0,
      allocations: [],
      status: "completed",
      autoClosed: true,
      needsReview: true,
      autoClosedAt: new Date().toISOString(),
      notes: "Demo entry: planted to show what a forgotten punch-out looks like.",
    };

    const dateKey = punchInIso.split("T")[0];
    await kv.set(`time_entry_history:${employeeId}:${dateKey}:${id}`, entry);

    return c.json({
      success: true,
      entry,
      where: "HR & Employee hub → Payroll tab. Remove it with DELETE on this same path.",
    });
  } catch (error) {
    console.error("Error planting demo held shift:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

timeTrackingRouter.delete("/dev/demo-held-shift", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const all = ((await kv.getByPrefix("time_entry_history:")) as any[]) || [];
    // Both conditions, not either. The id prefix alone would be enough today,
    // but a clean-up that deletes timesheets should not rest on a naming
    // convention holding.
    const mine = all.filter((e: any) =>
      e?.demo === true && String(e?.id || "").startsWith(DEMO_SHIFT_PREFIX));

    for (const e of mine) {
      await kv.del(await historyKeyFor(e));
    }
    return c.json({ success: true, removed: mine.length });
  } catch (error) {
    console.error("Error removing demo held shifts:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ── Field tasks (the technician's daily schedule) ──────────────────────────────
// Genuinely persistent, KV-backed tasks keyed by employee. Replaces the static
// array that previously hardcoded the mobile app's "Today's Tasks".

// List tasks for an employee
timeTrackingRouter.get("/tasks/:employeeId", async (c) => {
  const employeeId = c.req.param("employeeId");
  const denial = requireEmployeeAccess(c, employeeId);
  if (denial) return denial;
  try {
    const tasks = (await kv.getByPrefix(`time_task:${employeeId}:`)) || [];
    tasks.sort((a: any, b: any) => new Date(a?.scheduledAt || 0).getTime() - new Date(b?.scheduledAt || 0).getTime());
    return c.json({ success: true, tasks });
  } catch (error) {
    console.error("Error fetching tasks:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Create a task for an employee
timeTrackingRouter.post("/tasks/:employeeId", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;
  try {
    const employeeId = c.req.param("employeeId");
    const body = await c.req.json();
    const { title, location, scheduledAt, status } = body;
    if (!title) {
      return c.json({ success: false, error: "Task title is required" }, 400);
    }
    const id = `TASK-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const task = {
      id,
      employeeId,
      title,
      location: location || "",
      scheduledAt: scheduledAt || new Date().toISOString(),
      status: status || "pending",
      createdAt: new Date().toISOString(),
    };
    await kv.set(`time_task:${employeeId}:${id}`, task);
    return c.json({ success: true, task });
  } catch (error) {
    console.error("Error creating task:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// Update a task's status
timeTrackingRouter.post("/tasks/:employeeId/:taskId/status", async (c) => {
  const employeeId = c.req.param("employeeId");
  const denial = requireEmployeeAccess(c, employeeId);
  if (denial) return denial;
  try {
    const taskId = c.req.param("taskId");
    const body = await c.req.json();
    const { status } = body;
    const key = `time_task:${employeeId}:${taskId}`;
    const task = await kv.get(key);
    if (!task) {
      return c.json({ success: false, error: "Task not found" }, 404);
    }
    task.status = status || task.status;
    task.updatedAt = new Date().toISOString();
    await kv.set(key, task);
    return c.json({ success: true, task });
  } catch (error) {
    console.error("Error updating task status:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

export default timeTrackingRouter;

/**
 * The companies an employee can be employed by, and what their hours cost.
 *
 * Eric: "yes editable as long as i can link them to what company."
 *
 * Only the organisations that can actually employ somebody — a customer or a
 * landlord is a household, not an employer, and offering them in a picker
 * would invite a mis-assignment that nothing downstream would question.
 */
/*
 * Registered at "/employers", not "/time/employers".
 *
 * The router is already mounted under /time-tracking, so the extra segment made
 * the real path /time-tracking/time/employers — and the only caller, the HR
 * hub's employer picker, asks for /time-tracking/employers. It had been
 * answering 404 since it was written, and the picker swallows the failure by
 * design ("must not stop employees loading"), so the list was simply always
 * empty. Same for the burden field below, where the save reported an error
 * nobody connected to a path.
 */
timeTrackingRouter.get("/employers", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;

  const { data, error } = await db
    .from("organizations")
    .select("id, name, type, labor_burden_percent")
    .in("type", ["operator", "exchange_business", "vendor", "subcontractor"])
    .eq("status", "active")
    .order("name");

  if (error) {
    console.error("[time] employers failed:", error.message);
    return c.json({ success: false, error: error.message }, 500);
  }

  return c.json({
    success: true,
    employers: (data || []).map((o: any) => ({
      id: o.id,
      name: o.name,
      type: o.type,
      laborBurdenPercent: o.labor_burden_percent === null ? null : Number(o.labor_burden_percent),
    })),
  });
});

/**
 * Set what a company's W-2 hour costs on top of the wage.
 *
 * Null clears it, and clearing means no burden is applied rather than zero
 * burden being asserted — the screen says "not set" and the cost is the bare
 * rate. Nothing here touches existing margin figures: `hourlyCostRate` is
 * unchanged and `burdenedHourlyCost` is not yet wired into job costing. That
 * is a separate, deliberate change, because it moves every margin at once.
 */
timeTrackingRouter.put("/employers/:orgId/burden", async (c) => {
  const denial = requireAdmin(c);
  if (denial) return denial;

  const body = await c.req.json().catch(() => ({}));
  const raw = body?.laborBurdenPercent;

  let value: number | null = null;
  if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      return c.json({ success: false, error: "Burden must be a percentage between 0 and 100." }, 400);
    }
    value = n;
  }

  const { error } = await db
    .from("organizations")
    .update({ labor_burden_percent: value, updated_at: new Date().toISOString() })
    .eq("id", c.req.param("orgId"));

  if (error) {
    console.error("[time] burden update failed:", error.message);
    return c.json({ success: false, error: error.message }, 500);
  }

  return c.json({ success: true, laborBurdenPercent: value });
});
