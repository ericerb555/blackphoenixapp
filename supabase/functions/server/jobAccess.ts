/**
 * Is this job this person's to put work or money against?
 *
 * ONE ANSWER, because there were about to be two. `time-tracking.tsx` decides
 * it inline for clocking on, and its own neighbouring comment warns against
 * "a fourth copy" of a rule — so adding a second copy for receipts was the
 * wrong way to build the second caller.
 *
 * The rule, unchanged from the one punch-in already applied:
 *
 *   the job has to exist     a bare id is not a job. Refusing an unknown id
 *                            rather than accepting it is what stops time and
 *                            money landing on a key nothing reads.
 *   and one of
 *     an administrator       the office books and allocates for everybody
 *     booked on it           there is an appointment for this person on this
 *                            job — the ordinary case, and what "add an
 *                            employee to a job" creates
 *     assigned to it         the older per-request assignment, kept because
 *                            quotes raised before crew booking existed carry
 *                            it and those jobs are still live
 *
 * Deliberately NOT "is a member of staff". Any employee passing that test
 * could charge any job in the company, which is how a cost lands on the wrong
 * customer's invoice.
 *
 * Pure. The callers do the reading.
 */

export interface JobAccessInput {
  /** Did we find a work request with this id? */
  jobExists: boolean;
  /** `c.get('admin')` — the office. */
  isAdmin?: boolean;
  /** Is there an appointment for this person on this job? */
  booked?: boolean;
  /** The older per-request assignment. */
  assigned?: boolean;
}

export function mayUseJob(input: JobAccessInput): boolean {
  if (!input?.jobExists) return false;
  return Boolean(input.isAdmin || input.booked || input.assigned);
}

/**
 * The sentence somebody gets when the answer is no.
 *
 * Says what to do about it. "Forbidden" leaves a person on a roof with no idea
 * whether to ring the office or try again, and the fix is nearly always the
 * same one.
 */
export function jobRefusalFor(input: JobAccessInput): string {
  if (!input?.jobExists) return 'That job could not be found.';
  return 'That job is not yours to work on. Ask the office to put you on it first.';
}

/** The ids somebody is booked on, from their appointments. */
export function bookedJobIds(appointments: unknown): Set<string> {
  const rows = Array.isArray(appointments) ? appointments : [];
  return new Set(
    rows
      .map((a: any) => String(a?.workRequestId || a?.estimateId || '').trim())
      .filter(Boolean),
  );
}
