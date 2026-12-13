/**
 * WHEN A JOB BECOMES ACTIVE, AND THE ONE PLACE THAT DECIDES IT.
 *
 * This was in `index.tsx`. It moved on 2026-12-13 because a third trigger
 * needed it — Eric, 2026-12-13: *"this should move them to billable and
 * active"*, about attaching hours to a quoted job — and `time-tracking.tsx`
 * cannot import from `index.tsx`: index imports the time-tracking router, so
 * reaching back would be a cycle.
 *
 * Moved rather than copied. A second answer to "is this job active" is the
 * precise thing the notes below were written to prevent, and a cycle is not a
 * good enough reason to create one.
 */
import * as kv from "./kv_store.tsx";
import { persistWorkRequest } from "./workRequests.ts";

/**
 * Already active, or further along than active.
 *
 * THREE things advance a job now — a settled deposit, the office saying so by
 * hand, and (2026-12-13) attaching hours to a quoted job. All three must be
 * forward-only for the same reason: a second deposit, a mis-click on a job
 * already underway, or an hour booked against finished work must never drag
 * that job back to `approved`. One list, so the triggers cannot drift apart
 * on what "already active" means.
 */
export const ACTIVE_OR_LATER = ['approved', 'assigned', 'in-progress', 'completed', 'closed'];

/**
 * A PAID DEPOSIT MAKES THE JOB ACTIVE.
 *
 * Eric, 2026-12-01: *"micheals needs to got active si when we get a
 * deposite..."*
 *
 * WHAT WAS WRONG, MEASURED
 *
 * "Active jobs" on the dashboard counts WORK REQUESTS whose status is
 * assigned, in-progress or approved. Nothing in the payment path touched that
 * status, so a $17,000 deposit left Michael's job at `pending` and the figure
 * read 1 when it should have read 2. The deposit was recorded perfectly
 * everywhere else — the receipt, the schedule, the portal — and the one number
 * Eric looks at did not move.
 *
 * APPROVED, NOT IN-PROGRESS. Money is in and the work is real, but nobody is
 * going anywhere yet; `in-progress` is what the crew booking sets, because
 * that is when somebody is actually due on site. Both count as active, so the
 * dashboard moves on the deposit and the distinction still means something.
 *
 * ONLY FORWARD. A job already assigned or in progress is left alone: a second
 * draw must never drag a job that is underway back to approved.
 *
 * The work request is the job, deliberately. There are `job:` records too —
 * stubs opened when a request arrives, all of them carrying no status at all,
 * read by nothing. Advancing those as well would be keeping two answers to
 * "is this job active", so the stub is stamped for provenance only and the
 * work request stays the truth. See tasks/found-not-fixed.md.
 */
/**
 * ADVANCE ONE JOB TO ACTIVE, and the only place that decides what that means.
 *
 * Extracted so a JUNK deposit can do the same thing a quote deposit does.
 * Eric, 2026-12-02: "lets make number 3 real".
 *
 * The two deposits resolve their job differently — a quote deposit through
 * `payment.quoteId` → `quote.workRequestId`, a junk deposit through
 * `estimate.workRequestId` — and that is the only difference between them. The
 * forward-only rule, the status it lands on and the provenance it stamps are
 * one answer here rather than two that drift. The comment above is emphatic
 * that there must be one answer to "is this job active"; a second copy keyed
 * off estimates would have been exactly that.
 */
export async function advanceJobToActive(
  workRequestId: string,
  how: { activatedBy: string; paymentId?: string | null; jobId?: string },
): Promise<{ moved: boolean; to?: string; workRequestId?: string }> {
  const wrId = String(workRequestId || '').trim();
  if (!wrId) return { moved: false };

  const wr = await kv.get(`wr:${wrId}`).catch(() => null) as any;
  if (!wr?.id) return { moved: false };

  const status = String(wr.status || '').trim().toLowerCase();
  /* Already active, or further along. Forward only. */
  if (ACTIVE_OR_LATER.includes(status)) {
    return { moved: false, to: status, workRequestId: wrId };
  }

  const now = new Date().toISOString();
  await persistWorkRequest({
    ...wr,
    status: 'approved',
    depositPaidAt: wr.depositPaidAt || now,
    activatedBy: how.activatedBy,
    activatedFromPaymentId: how.paymentId || null,
    updated_at: now,
  });
  return { moved: true, to: 'approved', workRequestId: wrId };
}
