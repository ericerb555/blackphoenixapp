/**
 * The work board: every job, every person, one day at a time.
 *
 * Eric, 2026-12-01: *"we need to make a scheduling work page where i can see
 * all the jobs and all the employees"*.
 *
 * WHY THIS IS A SERVER PROJECTION AND NOT A SCREEN JOINING FOUR FETCHES
 *
 * The board's whole value is the join: a job is "needs a crew" only in
 * relation to the appointments, and a person is free only in relation to the
 * appointments AND their time off AND their working pattern. That last rule is
 * `availabilityOn` in `availability.ts`, which is deliberately the ONE copy —
 * `tests/jobActiveAndCrew.test.ts` asserts the junk booking and the crew
 * booking both read it rather than carrying their own. A browser cannot import
 * a Deno module, so a screen computing "free" for itself would be a fourth
 * copy of that rule, drifting quietly.
 *
 * So the join happens here, where the rule already lives, and the page renders
 * what it is told.
 *
 * WHAT IS PURE AND WHAT IS NOT
 *
 * Everything in this file is pure: records in, projection out. The reading of
 * KV and the call into `availabilityOn` stay in the route, so every
 * classification below is provable without a store. The classification is the
 * part that decides what Eric sees as outstanding work, which makes it worth
 * testing directly.
 */

/** A job somebody is expected to turn up to. The dashboard counts these. */
export const ACTIVE_JOB_STATUSES = ['approved', 'assigned', 'in-progress'];

/** Finished, or never going to happen. Off the board. */
export const CLOSED_JOB_STATUSES = ['completed', 'closed', 'cancelled', 'declined', 'lost'];

export interface BoardJob {
  id: string;
  title: string;
  customer: string;
  status: string;
  location: string;
  serviceType: string;
  priority: string;
  /** What the customer asked for, when they said. */
  wanted: { earliest: string; latest: string; preferred: string };
  active: boolean;
  closed: boolean;
}

const str = (v: any): string => String(v ?? '').trim();

/** The name a human would call this job. */
export function boardTitle(wr: any): string {
  return str(wr?.project_name)
    || str(wr?.projectName)
    || str(wr?.title)
    || str(wr?.serviceType)
    || str(wr?.project_type)
    || `Job ${str(wr?.id).slice(-6)}`;
}

/** Who it is for. */
export function boardCustomer(wr: any): string {
  return str(wr?.client_name) || str(wr?.customerName) || str(wr?.client_info?.name) || str(wr?.client_email);
}

/**
 * Where it is.
 *
 * Street first, then town and state, because a crew reads the street. A bare
 * state is not an address — the same rule the estimator's brief applies.
 */
export function boardLocation(wr: any): string {
  const street = str(wr?.site_address) || str(wr?.location) || str(wr?.propertyAddress);
  const town = [str(wr?.city), str(wr?.state)].filter(Boolean).join(', ');
  if (street && town) return `${street}, ${town}`;
  return street || town;
}

export function boardJobView(wr: any): BoardJob {
  const status = str(wr?.status).toLowerCase();
  return {
    id: str(wr?.id),
    title: boardTitle(wr),
    customer: boardCustomer(wr),
    status,
    location: boardLocation(wr),
    serviceType: str(wr?.serviceType) || str(wr?.project_type),
    priority: str(wr?.priority_level) || str(wr?.priority),
    wanted: {
      earliest: str(wr?.earliestDate),
      latest: str(wr?.latestDate),
      preferred: str(wr?.preferredDate),
    },
    active: ACTIVE_JOB_STATUSES.includes(status),
    closed: CLOSED_JOB_STATUSES.includes(status),
  };
}

/** The appointments belonging to one job, cancelled ones excluded. */
export function appointmentsForJob(appointments: any[], jobId: string): any[] {
  const id = str(jobId);
  if (!id) return [];
  return (appointments || []).filter((a: any) => {
    if (!a || str(a.status).toLowerCase() === 'cancelled') return false;
    return str(a.workRequestId) === id || str(a.estimateId) === id || str(a.jobId) === id;
  });
}

/**
 * Does this job still need somebody sent to it?
 *
 * Active, and nobody booked on or after the day being looked at. A job whose
 * only appointments are in the past needs a crew again — that is either a
 * second visit or a day that was missed, and both are work Eric has to see.
 * A job that is not active is not outstanding: an unsold quote needs a price,
 * not a crew.
 */
export function jobNeedsCrew(job: BoardJob, appointments: any[], fromDate: string): boolean {
  if (!job.active) return false;
  const mine = appointmentsForJob(appointments, job.id);
  if (mine.length === 0) return true;
  /* YYYY-MM-DD compares correctly as a string and carries no timezone. */
  return !mine.some((a: any) => str(a.date) >= str(fromDate));
}

/** One line per person per booking, for the day being looked at. */
export function dayBookings(appointments: any[], employeeId: string, date: string): any[] {
  const id = str(employeeId);
  const on = str(date);
  return (appointments || [])
    .filter((a: any) => a
      && str(a.employeeId) === id
      && str(a.date) === on
      && str(a.status).toLowerCase() !== 'cancelled')
    .sort((a: any, b: any) => str(a.time).localeCompare(str(b.time)));
}

/**
 * Sorted so the top of the list is the work that is waiting.
 *
 * Needs a crew first, then by what the customer asked for — a job wanted on
 * Thursday outranks one with no date, because the one with a date has a
 * promise attached to it. Then urgency, then newest.
 */
export function boardOrder(a: { needsCrew?: boolean; job: BoardJob }, b: { needsCrew?: boolean; job: BoardJob }): number {
  if (Boolean(a.needsCrew) !== Boolean(b.needsCrew)) return a.needsCrew ? -1 : 1;
  const aWhen = a.job.wanted.preferred || a.job.wanted.earliest || '';
  const bWhen = b.job.wanted.preferred || b.job.wanted.earliest || '';
  if (Boolean(aWhen) !== Boolean(bWhen)) return aWhen ? -1 : 1;
  if (aWhen && bWhen && aWhen !== bWhen) return aWhen.localeCompare(bWhen);
  const rank = (p: string) => (p === 'urgent' ? 0 : p === 'high' ? 1 : p === 'medium' ? 2 : 3);
  const byPriority = rank(a.job.priority.toLowerCase()) - rank(b.job.priority.toLowerCase());
  if (byPriority !== 0) return byPriority;
  return b.job.id.localeCompare(a.job.id);
}
