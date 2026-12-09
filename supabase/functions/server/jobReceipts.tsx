/**
 * A receipt, added by the person who bought the thing.
 *
 * Eric, 2026-12-02: "i just want to allow them to punch in and get paid off
 * that job, as well ass add reciepts."
 *
 * APPEND-ONLY, AND THAT IS THE WHOLE DESIGN.
 *
 * The route that already existed for job costs, `POST /job-financials/kv`,
 * takes a key and a WHOLE value and writes it last-wins — for purchases, the
 * entire array for one job. `jobFinancialService` is a localStorage cache that
 * hydrates on page load, so a phone posting its own copy would have deleted
 * every receipt added since that copy was loaded, and a stale copy is the
 * normal case rather than the unlucky one. It is also unscoped: any staff
 * account could write any job's costs.
 *
 * So this adds ONE record, server side, reading the stored array itself. The
 * rules are in `jobReceipt.ts` with tests; who may touch a job is
 * `jobAccess.ts`, shared with clocking on rather than copied.
 *
 * The record it writes is `PurchaseEntry` under the key `purchases_<jobId>` —
 * the same shape and the same place `jobFinancialService` already writes and
 * `job-financials` already rolls into a job's cost. A separate receipts store
 * would be a second answer to "what did this job cost", and two subtotals is
 * worse than no receipts.
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import { verifiedActor } from "./requireStaff.ts";
import { splitDataUri } from "./dataUri.ts";
import { sniffImage } from "./imageSniff.ts";
import { looksLikePdf } from "./pdfSniff.ts";
import { mayUseJob, jobRefusalFor, bookedJobIds } from "./jobAccess.ts";
import { assignedToEmployee, allWorkRequests } from "./time-tracking.tsx";
import {
  receiptFrom, appendReceipt, looksLikeDuplicate, receiptsTotal,
  RECEIPT_CATEGORIES, PAID_WITH,
} from "./jobReceipt.ts";

export const jobReceiptsRouter = new Hono();

const PREFIX = "/make-server-3eae23a6";
const BUCKET = "project-photos";

/**
 * The same key `jobFinancialService` writes, under the same prefix
 * `job-financials` reads. Both halves are load-bearing: a receipt under a key
 * of its own is invisible to job costing, and one outside the prefix is
 * invisible to the snapshot the office hydrates from.
 *
 * The prefix is `jobfin:` — I had written `job_financials:` from the module's
 * name and the receipt would have gone somewhere nothing reads. Taken from
 * `job-financials.tsx:32`, not from the filename.
 */
const JOB_FIN_PREFIX = "jobfin:";
const purchasesKey = (jobId: string) => `${JOB_FIN_PREFIX}purchases_${jobId}`;

function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL") || "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
  );
}

const str = (v: unknown): string => String(v ?? "").trim();

/**
 * A link to one stored object, good for a few minutes.
 *
 * Returns null rather than throwing: a file that cannot be signed is a file
 * somebody cannot open, which is worth saying — it is not worth failing the
 * receipt that was recorded alongside it.
 */
async function signedUrlFor(path: string, seconds: number): Promise<string | null> {
  try {
    const { data, error } = await serviceClient().storage
      .from(BUCKET)
      .createSignedUrl(path, seconds);
    if (error || !data?.signedUrl) return null;
    return String(data.signedUrl);
  } catch {
    return null;
  }
}

/**
 * Keep the photograph, as a ref.
 *
 * NEVER a data URI on the record. `stripBase64` nulls every `data:` string on
 * work-request read and write, so a photo embedded on a record is silently
 * destroyed — and the bytes decide what the file is, because an iPhone sends
 * HEIC and a column holding something that is not an image must not be stored
 * under an image name. HEIC is converted on the device; `sniffImage` does not
 * recognise it, so one that arrives unconverted is refused here rather than
 * stored as a file nothing can open.
 *
 * Best effort by design: a photo that will not store is reported, and the
 * receipt is still recorded. The money was still spent.
 */
async function keepPhoto(
  dataUri: unknown, jobId: string, receiptId: string,
): Promise<{ ref?: string; error?: string }> {
  const raw = str(dataUri);
  if (!raw) return {};

  const split = splitDataUri(raw);
  if (!split) return { error: "That photo could not be read." };

  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(split.base64), (ch) => ch.charCodeAt(0));
  } catch {
    return { error: "That photo could not be decoded." };
  }

  const kind = sniffImage(bytes);
  if (!kind) {
    return {
      error: "That file is not an image we can read. If it came from an iPhone, "
        + "take the photo again in the app rather than attaching a HEIC file.",
    };
  }

  const path = `${jobId}/receipts/${receiptId}.${kind.ext}`;
  const { error } = await serviceClient().storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (error) {
    console.log(`[receipts] photo not stored for ${receiptId}: ${error.message}`);
    return { error: "The photo could not be saved, so the receipt was recorded without it." };
  }
  return { ref: `storage://${BUCKET}/${path}` };
}

/**
 * Is this job theirs to charge?
 *
 * The reads are here and the decision is in `jobAccess.ts`, shared with
 * punch-in. An administrator may charge any job because the office allocates
 * for everybody; anybody else has to be booked on it.
 */
async function jobCheck(c: any, jobId: string) {
  const actor = await verifiedActor(c);
  if (!actor?.email) {
    return { ok: false, status: 401, error: "Sign in to add a receipt." } as const;
  }

  const email = String(actor.email).toLowerCase();
  /*
   * THE EMPLOYEE ID IS THE AUTH USER ID. `time_employee:<id>` is keyed by it
   * and appointments carry it as `employeeId` — see `ensureOwnTimesheet`,
   * where `selfId` comes straight off the verified token. I had matched
   * appointments on an email field that does not exist on them, which would
   * have refused every crew member on every job.
   */
  const employeeId = String(actor.id || "");

  /*
   * A WORK REQUEST LIVES IN FOUR PLACES — `all_work_requests`,
   * `work_requests`, `work_requests_anonymous` and the `work_request:` prefix.
   * I had read `wr:` from one key I happened to have seen, which would have
   * found Michael's record and missed everything in those three arrays. The
   * loader is imported rather than re-derived.
   */
  const requests = (await allWorkRequests().catch(() => [])) as any[] || [];
  let job = requests.find((r: any) => str(r?.id) === jobId) || null;
  /*
   * And one more look for a job that has been CLOSED. `allWorkRequests` drops
   * finished work, which is right for clocking on and wrong here: materials
   * get bought on the last day and the receipt turns up the morning after.
   */
  if (!job && jobId) {
    job = (await kv.get(`wr:${jobId}`).catch(() => null))
      || (await kv.get(`work_request:${jobId}`).catch(() => null))
      || null;
  }

  const appointments = (await kv.getByPrefix("appointment:").catch(() => [])) as any[] || [];
  /* Cancelled bookings are not bookings — same filter as punch-in. */
  const mine = appointments.filter((a: any) =>
    a && String(a.employeeId || "") === employeeId && String(a.status || "") !== "cancelled");

  const employee = employeeId
    ? await kv.get(`time_employee:${employeeId}`).catch(() => null)
    : null;

  const access = {
    jobExists: Boolean(job),
    isAdmin: Boolean((actor as any).admin),
    booked: bookedJobIds(mine).has(jobId),
    /* The older per-request assignment, imported rather than reimplemented —
       it reads six field spellings and a free-text crew name. */
    assigned: assignedToEmployee(job, employee, { email }),
  };

  if (!mayUseJob(access)) {
    return { ok: false, status: 403, error: jobRefusalFor(access) } as const;
  }
  return { ok: true, actor, email, job, employee } as const;
}

/**
 * POST /jobs/:jobId/receipt-file — a photograph OR a document, kept privately.
 *
 * Eric, 2026-12-08: *"can the recipt also have a photo or an attachent pdf to
 * attach to it"*. Photos already worked and there can be several. A PDF could
 * not be attached anywhere near a receipt, and an emailed dump ticket is a PDF
 * far more often than it is a photograph.
 *
 * WHY NOT `/images/upload`, WHICH THE RECEIPT FORM ALREADY USES
 *
 * Two reasons, and either alone would do. It is the shared image route, so
 * teaching it about PDFs would quietly change what every other screen accepts
 * — the objection `pdfSniff.ts` records. And it returns a PUBLIC url: a
 * supplier's invoice carries what this company pays its suppliers, which has
 * no business in a bucket anybody can read. This writes to the same private
 * bucket the receipt photographs go to and hands back a `storage://` ref.
 *
 * THE BYTES DECIDE, as everywhere else here. A PDF by its signature, an image
 * by `sniffImage`, and anything else refused by name so "you sent a
 * spreadsheet" reads differently from "that photo is damaged".
 */
jobReceiptsRouter.post(`${PREFIX}/jobs/:jobId/receipt-file`, async (c) => {
  try {
    const jobId = str(c.req.param("jobId"));
    const check = await jobCheck(c, jobId);
    if (!check.ok) return c.json({ success: false, error: check.error }, check.status);

    const body = await c.req.json().catch(() => ({}));
    const split = splitDataUri(str((body as any)?.dataUrl));
    if (!split) return c.json({ success: false, error: "That file could not be read." }, 400);

    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(split.base64), (ch) => ch.charCodeAt(0));
    } catch {
      return c.json({ success: false, error: "That file could not be decoded." }, 400);
    }

    const pdf = looksLikePdf(bytes);
    const image = pdf ? null : sniffImage(bytes);
    if (!pdf && !image) {
      return c.json({
        success: false,
        error: `That is not a PDF or an image we can read${split.mediaType ? ` — it looks like ${split.mediaType}` : ""}.`
          + " If it came from an iPhone, take the photo again in the app rather than attaching a HEIC file.",
      }, 400);
    }

    const id = `file_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const ext = pdf ? "pdf" : image!.ext;
    const path = `${jobId}/receipts/${id}.${ext}`;
    const { error } = await serviceClient().storage
      .from(BUCKET)
      .upload(path, bytes, { contentType: pdf ? "application/pdf" : image!.mime, upsert: false });
    if (error) {
      console.log(`[receipts] file not stored for ${jobId}: ${error.message}`);
      return c.json({ success: false, error: "That file could not be saved." }, 500);
    }

    console.log(`[receipts] ${check.email} attached a ${pdf ? "document" : "photo"} to ${jobId}`);
    return c.json({
      success: true,
      ref: `storage://${BUCKET}/${path}`,
      kind: pdf ? "document" : "image",
      /* A link to look at it with, right now, without waiting for a reload.
         Short-lived on purpose — see the GET below for the lasting way in. */
      url: await signedUrlFor(path, 60 * 10),
    });
  } catch (err: any) {
    console.log("[receipts] could not attach:", err?.message || err);
    return c.json({ success: false, error: "That file could not be saved." }, 500);
  }
});

/**
 * GET /jobs/:jobId/receipt-file?ref=… — a fresh link to one we already hold.
 *
 * The record keeps a `storage://` ref and NEVER a usable url, which is the
 * rule `mediaSigning.ts` exists to enforce: a link that lasts is a link that
 * leaks, and a receipt is a supplier invoice. So opening one asks for a link
 * at the moment somebody clicks, and that link is good for ten minutes.
 *
 * The ref is checked against this job's own folder before anything is signed.
 * Without that, a ref in the query string is a way to ask for a signed link to
 * any object in the bucket — including another job's.
 */
jobReceiptsRouter.get(`${PREFIX}/jobs/:jobId/receipt-file`, async (c) => {
  try {
    const jobId = str(c.req.param("jobId"));
    const check = await jobCheck(c, jobId);
    if (!check.ok) return c.json({ success: false, error: check.error }, check.status);

    const ref = str(c.req.query("ref"));
    const prefix = `storage://${BUCKET}/${jobId}/receipts/`;
    if (!ref.startsWith(prefix) || ref.includes("..")) {
      return c.json({ success: false, error: "That file is not on this job." }, 400);
    }

    const url = await signedUrlFor(ref.slice(`storage://${BUCKET}/`.length), 60 * 10);
    if (!url) return c.json({ success: false, error: "That file could not be opened." }, 404);
    return c.json({ success: true, url });
  } catch (err: any) {
    console.log("[receipts] could not sign:", err?.message || err);
    return c.json({ success: false, error: "That file could not be opened." }, 500);
  }
});

/**
 * POST /jobs/:jobId/receipts — one receipt, appended.
 *
 * The amount, the vendor and the day come from the body; WHO PAID comes from
 * the token and never from the body, because that is who gets reimbursed.
 */
jobReceiptsRouter.post(`${PREFIX}/jobs/:jobId/receipts`, async (c) => {
  try {
    const jobId = str(c.req.param("jobId"));
    const check = await jobCheck(c, jobId);
    if (!check.ok) return c.json({ success: false, error: check.error }, check.status);

    const body = await c.req.json().catch(() => ({}));
    const id = `purchase_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

    const photo = await keepPhoto((body as any)?.photo, jobId, id);

    const built = receiptFrom(body as any, {
      jobId,
      submittedBy: check.email,
      /* The name off their timesheet record. `verifiedActor` is a flat
         { email, staff, admin, id } and carries no display name — I had
         reached for user_metadata that is not there. */
      submittedByName: str((check.employee as any)?.name),
      receiptUrl: photo.ref,
      id,
      now: new Date().toISOString(),
    });
    if (!built.ok || !built.receipt) {
      return c.json({ success: false, error: built.error || "That receipt could not be read." }, 400);
    }

    const key = purchasesKey(jobId);
    const stored = (await kv.get(key).catch(() => null)) as any;
    /*
     * `job-financials` wraps each row as `{ key, value }`, so the array is one
     * level in. Read defensively: a record written before that wrapper, or by
     * hand, is still somebody's cost.
     */
    const existing = Array.isArray(stored?.value) ? stored.value
      : Array.isArray(stored) ? stored : [];

    const duplicate = looksLikeDuplicate(existing, built.receipt);
    const next = appendReceipt(existing, built.receipt);
    await kv.set(key, { key: `purchases_${jobId}`, value: next });

    console.log(
      `[receipts] ${check.email} added ${built.receipt.vendor} $${built.receipt.totalCost}`
      + ` to ${jobId}${photo.ref ? " with a photo" : ""}${duplicate ? " (looks like a duplicate)" : ""}`,
    );

    return c.json({
      success: true,
      receipt: built.receipt,
      total: receiptsTotal(next),
      count: next.length,
      /* Said, not enforced. Two identical receipts in a day do happen. */
      ...(duplicate ? { warning: "This looks like one already added today — check before you submit another." } : {}),
      ...(photo.error ? { photoWarning: photo.error } : {}),
    });
  } catch (err: any) {
    console.log("[receipts] could not add:", err?.message || err);
    return c.json({ success: false, error: "The receipt could not be saved." }, 500);
  }
});

/**
 * GET /jobs/:jobId/receipts — what has been put against this job.
 *
 * Scoped the same way as adding one. A crew member seeing the job's receipts
 * is seeing their own work and their colleagues'; somebody not on the job sees
 * nothing, because a job's costs name suppliers and amounts.
 */
jobReceiptsRouter.get(`${PREFIX}/jobs/:jobId/receipts`, async (c) => {
  try {
    const jobId = str(c.req.param("jobId"));
    const check = await jobCheck(c, jobId);
    if (!check.ok) return c.json({ success: false, error: check.error }, check.status);

    const stored = (await kv.get(purchasesKey(jobId)).catch(() => null)) as any;
    const rows = Array.isArray(stored?.value) ? stored.value
      : Array.isArray(stored) ? stored : [];

    return c.json({
      success: true,
      receipts: rows,
      total: receiptsTotal(rows),
      categories: RECEIPT_CATEGORIES,
      paidWith: PAID_WITH,
    });
  } catch (err: any) {
    console.log("[receipts] could not read:", err?.message || err);
    return c.json({ success: false, error: "The receipts could not be read." }, 500);
  }
});

export default jobReceiptsRouter;
