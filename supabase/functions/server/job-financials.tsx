/**
 * Job financials — the company's own costing, mirrored server-side.
 *
 * WHY IT WAS NOT MOUNTED, AND WHY IT COULD NOT SIMPLY BE MOUNTED
 *
 * The frontend's JobFinancialService keeps granular localStorage keys
 * (`job_financials`, `time_entries_<jobId>`, `purchases_<jobId>`) and mirrors
 * each one here so the data survives a browser and follows a person between
 * devices. That part is sound. What was not sound is the shape these two routes
 * had while nobody could reach them:
 *
 *   GET  /snapshot  returned every record under the prefix, to any caller
 *   POST /kv        wrote any key with any value, from any caller
 *
 * That is a skeleton key over the company's job costing — every job's labour,
 * purchases, margins — readable and writable by anyone past the auth wall,
 * which is every signed-in portal account: tenants, advertisers, vendors,
 * customers. The same shape was found and removed from `/kv/*` earlier in this
 * project; mounting this without fixing it would have put it straight back.
 *
 * So both routes are staff-only, and the write is confined to the key shapes the
 * service actually uses. An arbitrary key means an arbitrary record, and a
 * prefix is not a permission.
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import { trustedRole } from "./trustedRole.ts";
import { recordedOpenAIFetch } from "./aiLedger.ts";

const router = new Hono();

const PREFIX = "jobfin:";

const STAFF = new Set([
  "owner", "admin", "master_admin", "super_admin", "superadmin",
  "management", "staff", "employee", "project_manager", "estimator", "office",
]);

/**
 * Is this caller staff?
 *
 * Read from `app_metadata` through the shared `trustedRole`, never from
 * `user_metadata` — an account can write its own `user_metadata`, so trusting it
 * would let anybody grant themselves the company's costing by editing their own
 * profile.
 */
async function isStaff(c: any): Promise<boolean> {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") || "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    );
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data?.user) return false;
    return STAFF.has(trustedRole(data.user));
  } catch {
    return false;
  }
}

/**
 * The keys the service actually writes, taken from `jobFinancialService.tsx`
 * rather than guessed — `job_financials`, `job_activity_logs`, and four
 * per-job families.
 *
 * The route used to take whatever string it was handed. Anchored patterns mean a
 * caller cannot invent a key to squat on and cannot walk out of the prefix. If a
 * new key family is added to the service, it is added here too — a write that
 * silently fails is worse than one that is refused, so the 400 says which key
 * was rejected.
 */
const ALLOWED_KEY = new RegExp(
  '^(job_financials|job_activity_logs'
  /*
   * `notes` joined the families on 2026-12-02, with the job detail view.
   *
   * Eric: *"i can click on it and open it to add in notes photos ajust time
   * and enter in reciepts"*. A note is written by a person and a log line is
   * written by the system, so they are separate families rather than one —
   * mixing them would mean somebody's note disappearing into an audit trail
   * nothing displays.
   */
  + '|(?:time_entries|purchases|materials|job_folders|job_activity_logs|notes)_[A-Za-z0-9_-]{1,64})$',
);

router.get("/make-server-3eae23a6/job-financials/snapshot", async (c) => {
  if (!await isStaff(c)) {
    // Empty rather than an error: this is the company's costing, and confirming
    // that there is something here to be refused is itself worth nothing to a
    // caller who may not have it.
    return c.json({ success: true, entries: [] });
  }
  try {
    const rows = (await kv.getByPrefix(PREFIX)) || [];
    const entries = rows.filter((r: any) => r && typeof r.key === "string");
    return c.json({ success: true, entries });
  } catch (err) {
    console.log("Error loading job-financials snapshot:", err);
    return c.json({ success: false, error: String(err) }, 500);
  }
});

router.post("/make-server-3eae23a6/job-financials/kv", async (c) => {
  if (!await isStaff(c)) {
    return c.json({ success: false, error: "Only the company can record job costs." }, 403);
  }
  try {
    const { key, value } = await c.req.json();
    if (typeof key !== "string" || !key) {
      return c.json({ success: false, error: "key is required" }, 400);
    }
    if (!ALLOWED_KEY.test(key)) {
      return c.json({ success: false, error: `"${key}" is not a job-financials key.` }, 400);
    }
    await kv.set(`${PREFIX}${key}`, { key, value });
    return c.json({ success: true });
  } catch (err) {
    console.log("Error saving job-financials kv:", err);
    return c.json({ success: false, error: String(err) }, 500);
  }
});

/**
 * POST /job-financials/read-receipt — the photo fills the form in.
 *
 * Eric, 2026-12-02: *"the reciept catupture should be able to read the
 * receipts and add what the materials or what the reciept is for and record
 * the total and what the payment type is"*.
 *
 * IT SUGGESTS, IT NEVER SAVES. The route returns fields and writes nothing;
 * the screen puts them in the form for somebody to correct before saving. A
 * model misreading 1,860.00 as 186.00 on a job cost is the kind of error that
 * is only found at the end of the month, and the fix for that is a person
 * looking at the number while the receipt is still in their hand — not a
 * better prompt.
 *
 * STAFF ONLY, like everything else in this file: a receipt photo carries what
 * the company pays its suppliers.
 *
 * THROUGH THE LEDGER. `recordedOpenAIFetch` checks the kill switch before the
 * call and records the spend after it, so this capability can be stopped and
 * costed like every other one. The agent name is what the stop switch keys on.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: guess. Every field is nullable and the
 * prompt says to leave a field out rather than infer it. A blank vendor is
 * somebody typing six characters; an invented one is a purchase order against
 * a supplier that was never used.
 */
router.post("/make-server-3eae23a6/job-financials/read-receipt", async (c) => {
  if (!await isStaff(c)) {
    return c.json({ success: false, error: "Staff access is required." }, 403);
  }
  const openaiApiKey = Deno.env.get("OPENAI_API_KEY");
  if (!openaiApiKey) {
    return c.json({ success: false, error: "Receipt reading is not configured." }, 503);
  }
  try {
    const body = await c.req.json().catch(() => ({} as any));
    const dataUrl = String((body as any)?.dataUrl || "");
    if (!/^data:image\//.test(dataUrl) && !/^https?:\/\//.test(dataUrl)) {
      return c.json({ success: false, error: "Send the photo as a data URL." }, 400);
    }

    const prompt = [
      "You are reading a photograph of a purchase receipt for a building company.",
      "Return JSON of exactly this shape and nothing else:",
      '{"vendor":<string|null>,"date":<"YYYY-MM-DD"|null>,"total":<number|null>,',
      '"paymentType":<"card"|"cash"|"cheque"|"account"|"other"|null>,',
      '"description":<string|null>,"items":[<string>]}',
      "",
      "total is the FINAL amount paid including tax, as a number with no currency symbol.",
      "description is a short phrase naming what was bought, e.g. 'framing lumber and fixings'.",
      "items lists the material lines you can read, at most eight, each a short phrase.",
      "paymentType: read it from the tender line — VISA/MC/DEBIT mean card, 'CHANGE DUE' means cash.",
      "If you cannot read a field, use null. Never guess a vendor, a total or a date.",
    ].join("\n");

    const response = await recordedOpenAIFetch(
      { agent: "receipt-reader", operation: "read a receipt photo" },
      "https://api.openai.com/v1/chat/completions",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4.1-mini",
          messages: [{
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
            ],
          }],
          max_tokens: 600,
          response_format: { type: "json_object" },
        }),
      },
    );

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.log(`[receipt-reader] upstream ${response.status}: ${detail.slice(0, 200)}`);
      return c.json({ success: false, error: "The receipt could not be read." }, 502);
    }

    const payload = await response.json().catch(() => null) as any;
    const raw = payload?.choices?.[0]?.message?.content;
    let parsed: any = null;
    try { parsed = JSON.parse(String(raw || "{}")); } catch { parsed = null; }
    if (!parsed || typeof parsed !== "object") {
      return c.json({ success: false, error: "The receipt could not be read." }, 502);
    }

    /* Shaped here, so the screen never sees whatever the model felt like
       sending. A total that is not a positive number is no total. */
    const num = Number(parsed.total);
    const PAYMENTS = ["card", "cash", "cheque", "account", "other"];
    const payment = String(parsed.paymentType || "").toLowerCase();
    return c.json({
      success: true,
      reading: {
        vendor: parsed.vendor ? String(parsed.vendor).slice(0, 120) : null,
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date || "")) ? String(parsed.date) : null,
        total: Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null,
        paymentType: PAYMENTS.includes(payment) ? payment : null,
        description: parsed.description ? String(parsed.description).slice(0, 200) : null,
        items: Array.isArray(parsed.items)
          ? parsed.items.slice(0, 8).map((i: any) => String(i).slice(0, 80))
          : [],
      },
    });
  } catch (err: any) {
    /* A stopped agent throws AiStopped, and that is a refusal rather than a
       fault: the office turned it off. */
    const message = String(err?.message || err);
    const stopped = /stopped|AiStopped/i.test(message);
    console.log(`[receipt-reader] ${message.slice(0, 200)}`);
    return c.json(
      { success: false, error: stopped ? "Receipt reading is switched off." : "The receipt could not be read." },
      stopped ? 409 : 500,
    );
  }
});

export default router;
