/**
 * WHICH JOBS MAY CARRY HOURS.
 *
 * Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
 * attach hours too"*.
 *
 * WHY THIS IS NOT A STATUS CHECK. There is no `quoted` status. Production
 * holds work requests at `pending` (6), `assigned` (1) and `approved` (1),
 * and the quoted work lives somewhere else entirely: 13 `pipeline_<id>`
 * records at stage `quote-draft` or `quote-approved` — Kitchen renovation,
 * Closet remodel, Master bad remodel, Blow Drying Area and color area
 * rebuild, Add Gate with a lock off top deck. Filtering on
 * `status === 'quoted'` would have produced an empty picker.
 *
 * So a job may carry hours when EITHER:
 *
 *   • its work request is active — `ACTIVE_JOB_STATUSES`, the same list the
 *     board and the crew's own job list read, not a second opinion; or
 *   • it has a pipeline item, which means somebody has quoted it. Every
 *     pipeline stage is at or past `quote-draft`, so the existence of the
 *     record is the answer and there is no stage list to keep in step.
 *
 * A `pending` work request with no pipeline item is NOT a job. Measured
 * 2026-12-05: seven of eight work requests were `pending` with nobody
 * assigned, and showing them as work orders is the bug Eric reported then.
 *
 * WHAT ATTACHING HOURS TO A QUOTED ONE DOES is in `jobActivation.ts`: it
 * activates the job. This module only answers which ones may be offered.
 */
import { ACTIVE_JOB_STATUSES } from "./scheduleBoard.ts";

export interface BillableJob {
  /** The work request id, which is the job id everywhere else. */
  id: string;
  title: string;
  customer: string;
  /**
   * `active` — the work request is already a live job.
   * `quoted` — it is quoted and attaching hours will make it active.
   *
   * The screen shows this, because a promotion Eric cannot see coming is a
   * promotion he will not trust.
   */
  state: 'active' | 'quoted';
  /** The pipeline stage, when it came from there. For the screen to show. */
  stage?: string;
  /**
   * True when no work request record exists for this id yet. Attaching hours
   * builds one — see the note in `jobActivation.ts`. Five of Eric's thirteen
   * quoted jobs are in this state.
   */
  needsJobRecord?: boolean;
}

const str = (v: unknown): string => String(v ?? '').trim();

/** The title a pipeline item or work request goes by, under any spelling. */
function titleOf(row: any): string {
  return str(row?.title)
    || str(row?.project_name) || str(row?.projectName)
    || str(row?.serviceType) || str(row?.service_type) || str(row?.project_type)
    || 'Work order';
}

function customerOf(row: any): string {
  return str(row?.customerName) || str(row?.customer_name)
    || str(row?.clientName) || str(row?.client_name)
    || str(row?.client_info?.name);
}

/**
 * The jobs an administrator may book hours against.
 *
 * `pipelineItems` are the records under the `pipeline_` prefix; their key
 * suffix is the work request id, which is why `keyId` is passed alongside —
 * five of Eric's thirteen carry `workRequestId: null` while the key has had
 * the id all along.
 */
export function billableJobsFrom(
  workRequests: any[],
  pipelineItems: { keyId: string; item: any }[],
): BillableJob[] {
  const byId = new Map<string, BillableJob>();

  for (const r of workRequests || []) {
    const id = str(r?.id);
    if (!id) continue;
    if (!ACTIVE_JOB_STATUSES.includes(str(r?.status).toLowerCase())) continue;
    byId.set(id, { id, title: titleOf(r), customer: customerOf(r), state: 'active' });
  }

  for (const { keyId, item } of pipelineItems || []) {
    const id = str(item?.id) || str(item?.workRequestId) || str(keyId);
    if (!id) continue;
    /* An active job stays described as active: it is already billable, and
       saying "quoted" of a job underway would offer to activate it again. */
    if (byId.has(id)) {
      const existing = byId.get(id)!;
      byId.set(id, { ...existing, stage: str(item?.stage) || existing.stage });
      continue;
    }
    byId.set(id, {
      id,
      title: titleOf(item),
      customer: customerOf(item),
      state: 'quoted',
      stage: str(item?.stage) || 'quote-draft',
      needsJobRecord: !(workRequests || []).some((r) => str(r?.id) === id),
    });
  }

  return [...byId.values()].sort((a, b) => {
    /* Live jobs first — they are what hours usually go to; then by name, so
       the list does not reorder itself as stages move. */
    if (a.state !== b.state) return a.state === 'active' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}

/**
 * A WORK REQUEST FOR A QUOTED JOB THAT HAS NOT GOT ONE.
 *
 * Five of Eric's thirteen quoted jobs have no `wr:` record at all, and hours
 * bill to a work request. Eric, 2026-12-13: *"this should move them to
 * billable and active"* — so attaching hours builds the job record rather
 * than refusing.
 *
 * THE ID IS THE PIPELINE'S OWN, which is the whole point: the quote, the job
 * and the hours then share one identity instead of the quote pointing at
 * nothing. It is the id already in the pipeline key.
 *
 * NO EMAIL ADDRESS IS COPIED, deliberately. `ownsWorkRequest` grants portal
 * access to any signed-in account whose email matches `client_email`, so
 * putting a contact address on a job record hands whoever owns that address
 * the customer's job. `estimateToRequest.ts` has the same note and the same
 * omission for the same reason. The name and the title are enough to work
 * from, and Eric fills the rest in the editor if he needs it.
 */
export function workRequestFromQuotedJob(
  job: BillableJob,
  item: any,
  now: string,
  openedBy: string,
): any | null {
  const id = str(job?.id);
  if (!id) return null;
  return {
    id,
    status: 'pending',
    client_name: job.customer || customerOf(item) || 'Customer',
    title: job.title || titleOf(item),
    project_name: job.title || titleOf(item),
    serviceType: str(item?.serviceType) || 'General Service',
    description: str(item?.description),
    site_address: str(item?.location),
    /* Where this record came from, because a job that appeared because
       somebody booked an hour against a quote should say so. */
    openedFrom: 'hours-on-quote',
    openedBy,
    pipelineStage: str(item?.stage),
    created_at: now,
    updated_at: now,
  };
}

