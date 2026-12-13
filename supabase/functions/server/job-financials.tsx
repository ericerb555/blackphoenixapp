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
/* Receipts and note photographs are private now; a browser needs a signed link. */
import { signMediaValues } from "./mediaSigning.ts";

const router = new Hono();

import { redactCardNumbers, receiptDate } from "./receiptReading.ts";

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


/**
 * Mint readable links for job media that is no longer world-readable.
 *
 * Receipts and note photographs used to go to a PUBLIC bucket, which meant a
 * stored value was a working link for ever and for anybody — proved by
 * request on 2026-12-07, HTTP 200 and 1.8MB of JPEG with no credentials. New
 * uploads go to `make-57095a78-private` and are stored as
 * `storage://bucket/path`, so they need signing before a browser can show
 * them.
 *
 * NOTHING IS MIGRATED, AND NOTHING NEEDS TO BE. `parseStoredMedia` returns
 * null for any bucket that is not on the private list, and `signMediaValues`
 * leaves those values exactly as they are — so the receipts already holding
 * public URLs keep opening while every new one is private and expires in an
 * hour. The same trick let the project-photo buckets go private without
 * rewriting thousands of records.
 */
async function signJobMedia(entries: any[]): Promise<any[]> {
  /* The service role, because signing an object requires reaching storage;
     this route has already proved the caller is staff. */
  const sb = createClient(
    Deno.env.get("SUPABASE_URL") || "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
    { auth: { persistSession: false } },
  );

  return await Promise.all(entries.map(async (entry: any) => {
    const key = String(entry?.key || "");
    const value = entry?.value;
    if (!Array.isArray(value)) return entry;

    /* Purchases carry `receiptUrl` plus the newer `receiptUrls`; notes carry
       one `photoUrl`. Named rather than walked generically, so a field added
       later is a deliberate decision rather than a silent signing. */
    const fields = key.startsWith("purchases_")
      ? ["receiptUrl", "receiptUrls"]
      : key.startsWith("notes_") ? ["photoUrl"] : [];
    if (!fields.length) return entry;

    const rows = await Promise.all(value.map(async (row: any) => {
      if (!row || typeof row !== "object") return row;
      const next: any = { ...row };
      for (const field of fields) {
        const held = next[field];
        if (Array.isArray(held)) {
          next[field] = await signMediaValues(sb, held);
        } else if (typeof held === "string" && held) {
          next[field] = (await signMediaValues(sb, [held]))[0];
        }
      }
      return next;
    }));

    return { ...entry, value: rows };
  }));
}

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
    return c.json({ success: true, entries: await signJobMedia(entries) });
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
      '{"vendor":<string|null>,"storeNumber":<string|null>,"date":<"YYYY-MM-DD"|null>,',
      '"time":<"HH:MM"|null>,"subtotal":<number|null>,"tax":<number|null>,"total":<number|null>,',
      '"paymentType":<"credit"|"debit"|"cash"|"cheque"|"account"|"other"|null>,',
      '"kind":<"purchase"|"credit">,',
      '"invoiceNumber":<string|null>,"description":<string|null>,',
      '"items":[{"name":<string>,"quantity":<number|null>,"price":<number|null>,',
      '          "kind":<"purchase"|"credit">}]}',
      "",
      "vendor is the trading name. storeNumber is the branch if one is printed,",
      "like 'Store #417' or a town name beside the logo — otherwise null.",
      "time is the 24-hour clock time printed on the receipt.",
      "total is the FINAL amount paid including tax, a number, no currency symbol.",
      "subtotal and tax are the printed lines; leave either null if not shown.",
      "invoiceNumber is THE NUMBER THAT IDENTIFIES THIS TICKET, and it is the",
      "field most often missed. Report it EXACTLY as printed — every character,",
      "leading zeros, letters and dashes kept — and do not shorten it. It is",
      "printed under any of these words: INVOICE, INVOICE NO, RECEIPT, ORDER,",
      "ORDER NO, SALES ORDER, TICKET, TRANS, TRANSACTION, REF, DOC, SO#, #.",
      "It sits at the top beside the store details, or at the bottom beside the",
      "barcode. If more than one is printed, give the invoice or order number",
      "rather than the till, register, clerk or customer number.",
      "Do NOT report a card number in this field or any other — see below.",
      "description is a short phrase naming what was bought overall, e.g.",
      "'framing lumber and fixings'.",
      "items are the material lines, at most forty, each with its own quantity",
      "and price where the receipt prints them. Keep the line EXACTLY as the",
      "receipt prints it, including sizes and product codes — 2x4x8, 5/4x6-16,",
      "ABW66Z. Do not tidy, translate or summarise a line, and do not drop one",
      "because it is abbreviated.",
      "",
      "paymentType, read from the tender line at the bottom:",
      "  VISA, MASTERCARD, AMEX, 'CREDIT'        -> credit",
      "  DEBIT, INTERAC, 'CHEQUING', 'SAVINGS'   -> debit",
      "  'CHANGE DUE', 'CASH TEND'               -> cash",
      "  CHEQUE / CHECK                          -> cheque",
      "  'ON ACCOUNT', 'CHARGE', a trade account -> account",
      "Never report a card number, not even the last four digits.",
      "",
      "kind is WHICH WAY THE MONEY WENT, and it is NOT paymentType.",
      "paymentType is how it was paid — a VISA refund is still paymentType",
      "credit AND kind credit, and a VISA purchase is paymentType credit with",
      "kind purchase. Do not let the word on the tender line decide kind.",
      "",
      "kind is 'credit' when the receipt is money coming BACK: RETURN,",
      "REFUND, CREDIT MEMO, CREDIT NOTE, 'RETURNED MERCHANDISE', RMA, a",
      "negative total, or a total printed in brackets. Otherwise 'purchase'.",
      "Report every amount as a POSITIVE number even on a return — the sign",
      "is carried by kind, not by the figure.",
      "",
      "A RECEIPT CAN BE BOTH. Some tickets show an exchange: lines bought and",
      "lines returned on the same piece of paper, often with the returned ones",
      "negative or marked RTN. Give each item its own kind. Set the receipt's",
      "kind to whichever side the FINAL total falls on, and still report that",
      "total as a positive number.",
      "",
      "If you cannot read a field, use null. Never guess a vendor, a total,",
      "a date or a payment type. kind is the one field with a default: when",
      "nothing on the receipt suggests a return, it is 'purchase'.",
      "",
      /*
       * THE YEAR, which is the part that goes wrong. Three rows in the live
       * job read 2020-12-08, 2012-08-26 and 2023-12-03 off receipts bought
       * this month: the day and month were right and the year was invented.
       * Telling the model what today is costs nothing and gives it something
       * to check its own answer against; `receiptDate` refuses the rest.
       */
      `Today is ${new Date().toISOString().slice(0, 10)}. A receipt being`,
      "photographed is nearly always from the last few weeks. Read the year",
      "from the paper, and when the year is not legible use the current one —",
      "never guess a year from the look of the receipt.",
    ].join("\n");

    /*
     * THE STRONGER MODEL READS IT, AND THE CHEAPER ONE IS THE SAFETY NET.
     *
     * Eric, 2026-12-12: *"yes use the stronger model for the scanning"*, after
     * a receipt came in at $45,493 and the invoice numbers and years kept
     * coming back wrong. gpt-4.1-mini is $0.40/$1.60 per million tokens and
     * gpt-4.1 is $2.00/$8.00, so a receipt goes from about a quarter of a cent
     * to about a cent and a quarter. A misread total costs more than that the
     * first time it lands in a job's costs.
     *
     * The fallback is not politeness. A note in `ai-floorplan` and
     * `ai-blueprint-analysis` records that gpt-4o refuses vision requests
     * outright on this account while gpt-4.1-mini reads the same image, so a
     * model being unavailable for VISION specifically is a thing that has
     * already happened here. If the stronger one fails for any reason, the
     * one that has been reading these receipts all along still does.
     *
     * Each attempt is its own ledger row — the operation names the model — so
     * the dashboard shows what was actually spent and which model answered,
     * rather than one row that hides a retry. The kill switch is checked by
     * `recordedOpenAIFetch` before each call, and a stopped agent THROWS, so
     * turning the capability off stops both attempts rather than falling
     * through to the second.
     */
    const MODELS = ["gpt-4.1", "gpt-4.1-mini"] as const;
    let response: Response | null = null;
    for (const model of MODELS) {
      const attempt = await recordedOpenAIFetch(
        { agent: "receipt-reader", operation: `read a receipt photo (${model})` },
        "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${openaiApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [{
              role: "user",
              content: [
                { type: "text", text: prompt },
                { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
              ],
            }],
            /* Forty lines with names and prices do not fit in 1500 — a 45k
               lumber order is exactly the receipt whose detail matters most. */
            max_tokens: 3000,
            response_format: { type: "json_object" },
          }),
        },
      );
      if (attempt.ok) { response = attempt; break; }
      const detail = await attempt.text().catch(() => "");
      console.log(`[receipt-reader] ${model} upstream ${attempt.status}: ${detail.slice(0, 200)}`);
    }

    if (!response) {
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
       sending. A figure that is not a positive number is no figure. */
    const money = (v: unknown): number | null => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
    };
    const text = (v: unknown, max: number): string | null =>
      v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, max);

    const PAYMENTS = ["credit", "debit", "cash", "cheque", "account", "other"];
    const payment = String(parsed.paymentType || "").toLowerCase();

    /*
     * A CARD NUMBER IS NEVER CARRIED, whatever the model returns — and that is
     * now the ONLY thing taken out.
     *
     * Eric, 2026-12-12: *"the scanning ... hasnt been getting the invoice
     * numbers of the reciepts"*. It was reading them; this belt was deleting
     * them, because it removed every run of four or more digits and a receipt
     * number is a run of four or more digits.
     * `receiptReading.redactCardNumbers` holds the shaped rule and the
     * argument.
     */
    const noCardDigits = redactCardNumbers;

    const items = Array.isArray(parsed.items) ? parsed.items.slice(0, 40) : [];

    /* The date, and the year the model keeps inventing - see `receiptDate`. */
    const when = receiptDate(parsed.date, new Date().toISOString().slice(0, 10));

    return c.json({
      success: true,
      reading: {
        vendor: noCardDigits(text(parsed.vendor, 120)),
        storeNumber: noCardDigits(text(parsed.storeNumber, 60)),
        date: when.date,
        /* Said out loud, so the screen can report that a date was thrown away
           rather than leaving somebody to notice that it kept today's. */
        dateIgnored: when.ignored,
        time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(parsed.time || "")) ? String(parsed.time) : null,
        subtotal: money(parsed.subtotal),
        tax: money(parsed.tax),
        total: money(parsed.total),
        paymentType: PAYMENTS.includes(payment) ? payment : null,
        /*
         * DIRECTION, AND IT DEFAULTS TO PURCHASE.
         *
         * The one field here that is not nullable. Everything else leaves a
         * gap for a person to fill; a missing direction would leave the form
         * with nothing selected, and the safe answer is the overwhelmingly
         * common one. A purchase wrongly offered as a purchase is the status
         * quo; a return wrongly offered as a purchase is what Eric hit, and
         * the control on the form is right there to correct it.
         *
         * Note this is read from `kind` and NEVER from `paymentType`. A card
         * refund is paymentType 'credit' and kind 'credit'; a card purchase
         * is paymentType 'credit' and kind 'purchase'. Deriving one from the
         * other is the bug this whole change exists to remove.
         */
        kind: String(parsed.kind || "").toLowerCase() === "credit" ? "credit" : "purchase",
        invoiceNumber: noCardDigits(text(parsed.invoiceNumber, 60)),
        description: noCardDigits(text(parsed.description, 200)),
        items: items
          .map((i: any) => (typeof i === "string"
            ? { name: noCardDigits(text(i, 80)), quantity: null, price: null }
            : {
              name: noCardDigits(text(i?.name, 80)),
              quantity: Number.isFinite(Number(i?.quantity)) && Number(i?.quantity) > 0
                ? Number(i.quantity) : null,
              price: money(i?.price),
              /* Per line, so an exchange ticket — bought and returned on one
                 piece of paper — can become two records against one photo. */
              kind: String(i?.kind || "").toLowerCase() === "credit" ? "credit" : "purchase",
            }))
          .filter((i: any) => i.name),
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
