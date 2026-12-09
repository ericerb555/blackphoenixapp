/**
 * Photos and videos attached to a quote.
 *
 * WHY THIS EXISTS
 *
 * Eric asked why a new quote raised from the Command Center cannot take a
 * picture or a video. It could not because nothing in the quote flow ever
 * accepted a file: `StartQuoteModal` is text fields only, `QuoteToContractEditor`
 * has no file input, and neither the `Quote` nor the `WorkRequest` shape had
 * anywhere to put one. Not a bug — a missing feature.
 *
 * The photographs that matter are taken standing in front of the work, by
 * whoever is quoting it, and they are what the estimate gets argued over later.
 * So they attach to the quote itself rather than to the website gallery.
 *
 * WHY NOT `/media/upload` OR `/gallery/upload`
 *
 * `/gallery/upload` files things in the public website library, awaiting an
 * admin's decision to publish — a site photo of somebody's half-demolished
 * bathroom does not belong in a queue whose exit is the marketing page.
 * `/media/upload` is the right bucket but files everything in one flat
 * `media:all` index with no notion of what it belongs to, so there would be no
 * way to ask "what is attached to this quote" without scanning the library.
 *
 * This stores in the SAME private bucket media-library already uses, under its
 * own prefix, with one KV record per attachment keyed by quote. Listing a
 * quote's attachments is then one prefix read.
 *
 * NOTHING HERE IS PUBLIC
 *
 * The bucket is private and the URLs handed out are signed and expire. They are
 * minted fresh on every list rather than stored, because a stored URL is a URL
 * that works until it silently does not. `visibleToCustomer` is recorded per
 * attachment and defaults to FALSE — the customer-facing quote view does not
 * read it yet, and it is false so that turning that on later cannot
 * retroactively publish a photo somebody attached while it meant nothing.
 *
 * ENDPOINTS
 * - POST   /make-server-3eae23a6/quotes/:quoteId/attachments      multipart { file, caption?, visibleToCustomer? }
 * - GET    /make-server-3eae23a6/quotes/:quoteId/attachments
 * - PATCH  /make-server-3eae23a6/quotes/:quoteId/attachments/:id  JSON { caption?, visibleToCustomer? }
 * - DELETE /make-server-3eae23a6/quotes/:quoteId/attachments/:id
 *
 * AND, since 2026-12-08, reading a supplier's quote off one of them — see the
 * section at the foot of this file for why that lives here and not elsewhere:
 * - POST   /make-server-3eae23a6/quotes/:quoteId/attachments/:id/read-vendor-quote
 * - POST   /make-server-3eae23a6/quotes/:quoteId/vendor-quote-accepted
 * - GET    /make-server-3eae23a6/quotes/:quoteId/cost-variances
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";
import { sniffPhoto } from "./photoSniff.ts";
/* The one reader that signs work-request media — see its own note on why. */
import { readWorkRequests } from "./workRequestStore.ts";
/* The PDF signature check, extracted to be shared with job receipts. */
import { looksLikePdf } from "./pdfSniff.ts";
/* Reading a vendor's quote off one of these attachments — see the section at
   the foot of this file. The rules live in `vendorQuoteLines.ts`. */
import { recordedAnthropic } from "./aiLedger.ts";
import { fence, UNTRUSTED_PREAMBLE } from "./untrustedContent.ts";
import {
  shapeReading, shapeMatches, buildProposals, varianceNotes, catalogueRows,
  type QuoteMaterialRef, type MaterialCostProposal,
} from "./vendorQuoteLines.ts";
/* The ONE writer of catalogue lines, shared rather than copied — see its own
   note on why there is not a second one. */
import { importCatalogRows } from "./vendor-catalog.tsx";

const quoteAttachmentsRouter = new Hono();

/** The bucket media-library already created and keeps private. */
const BUCKET_NAME = "make-3eae23a6-media";

/**
 * 50MB, matching media-library's cap deliberately: the two write to the same
 * bucket, and that bucket was created with a 50MB `fileSizeLimit` (its own
 * comment records that 100MB made bucket creation 413). A larger cap here would
 * be a promise storage refuses to keep.
 */
const MAX_FILE_SIZE = 50 * 1024 * 1024;

const SIGNED_URL_TTL_SECONDS = 86400; // 24h, as media-library does

/**
 * THE DECLARED IMAGE TYPE IS NOT CONSULTED. See `sniffPhoto` in `photoSniff.ts`.
 *
 * This set used to be the gate, and it was wrong twice over — Eric found both
 * within the hour by pressing the button on his phone:
 *
 *  1. **It refused iPhone photographs.** A photo picked from an iOS library
 *     arrives as `image/heic`, which was not on the list, so every upload from
 *     the device the feature exists for was answered with 400.
 *
 *  2. **It advertised three formats that could never succeed.** `image/gif`,
 *     `image/bmp` and `image/tiff` passed this check and were then handed to
 *     `sniffImage`, which only knows JPEG, PNG and WebP — so they failed a
 *     second check with "not a readable image", which was both a refusal and a
 *     lie. An allowlist that disagrees with its own validator is worse than no
 *     allowlist, because it reads as permission.
 *
 * The lesson kept rather than the list: for an image, the only thing that
 * decides is the bytes. A declared type is used solely to route video, which
 * cannot be sniffed here.
 *
 * SVG is absent on purpose, unlike media-library's list. An SVG is a
 * script-bearing document and these are rendered back into a browser from our
 * own origin; a photo of a job site is never an SVG, so excluding it costs
 * nothing real. Nothing below can return one, so it cannot arrive by accident
 * either.
 */
/*
 * The PDF check moved to `pdfSniff.ts` when the receipt form needed documents
 * too — see that file, which carries the original reasoning for why it is NOT
 * folded into `sniffPhoto` or `mediaSniff`. Imported rather than copied: two
 * copies of a file signature is how one of them learns about a version digit.
 */

const VIDEO_TYPES = new Set([
  "video/mp4",
  "video/quicktime", // MOV — what an iPhone produces
  "video/webm",
  "video/x-msvideo", // AVI
  "video/x-matroska", // MKV
]);

function service() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// WHO IS ASKING
//
// Same rule, and the same role set, as saving the quote itself in `quotes.tsx`:
// staff only. This runs on the service-role client, which bypasses RLS, so the
// token check is the only thing between the public internet and the bucket —
// and the anon key ships in the browser bundle, so "signed in" alone is any
// account the public signup page can mint.
// ─────────────────────────────────────────────────────────────────────────────

const STAFF_ROLES = new Set([
  "owner",
  "platform_owner",
  "business_owner",
  "admin",
  "master_admin",
  "management",
]);

async function actor(c: any): Promise<{ email: string; staff: boolean; userId: string; name: string }> {
  const token = String(c.req.header("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return { email: "", staff: false, userId: "", name: "" };
  const { data, error } = await service().auth.getUser(token);
  const user = error ? null : data?.user;
  if (!user?.email) return { email: "", staff: false, userId: "", name: "" };

  const owners = (Deno.env.get("PLATFORM_OWNER_EMAILS") || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const email = String(user.email).toLowerCase();
  const role = String(
    user.app_metadata?.role || user.app_metadata?.accountType || "",
  ).toLowerCase().replace(/[\s-]+/g, "_");

  return {
    email,
    staff: owners.includes(email) || STAFF_ROLES.has(role),
    userId: String(user.id || ""),
    name: String(user.user_metadata?.full_name || user.email || ""),
  };
}

async function requireStaff(c: any): Promise<Response | null> {
  const { email, staff } = await actor(c);
  if (!email) return c.json({ success: false, error: "Sign in required." }, 401);
  if (!staff) return c.json({ success: false, error: "Administrator access is required." }, 403);
  return null;
}

/**
 * The quote id, reduced to something that can only be one path segment.
 *
 * It arrives from the URL and is dropped into both a storage path and a KV key,
 * so it gets the same treatment `media-library`'s `getFileExtension` learned to
 * apply to extensions: an id like `Q-1/../../elsewhere` would otherwise place
 * the object wherever that resolves to inside the bucket. Returns "" for
 * anything unusable, and callers refuse on "".
 */
function safeId(raw: string): string {
  return String(raw || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 120);
}

/** One harmless path segment, never the caller's own string. */
function safeExt(filename: string, fallback: string): string {
  const parts = String(filename || "").split(".");
  if (parts.length < 2) return fallback;
  const raw = parts[parts.length - 1].toLowerCase().replace(/[^a-z0-9]/g, "");
  return raw.slice(0, 8) || fallback;
}

let bucketPromise: Promise<void> | null = null;

/**
 * Ensure the bucket exists, once per isolate, on first use.
 *
 * Lazy rather than at module load: a storage round trip at import time slows
 * every cold start, including the requests that have nothing to do with
 * attachments, and can fail the deploy health check. The memo is cleared on
 * failure so one transient error cannot poison the isolate into never retrying.
 *
 * In practice media-library has already created this bucket; this exists so a
 * fresh project does not have its first attachment upload fail.
 */
function bucketReady(): Promise<void> {
  if (!bucketPromise) {
    bucketPromise = (async () => {
      const sb = service();
      const { data: buckets } = await sb.storage.listBuckets();
      if (buckets?.some((b) => b.name === BUCKET_NAME)) return;
      const { error } = await sb.storage.createBucket(BUCKET_NAME, {
        public: false,
        fileSizeLimit: MAX_FILE_SIZE,
      });
      const alreadyExists = error && (
        (error as any).statusCode === "409" ||
        (error as any).status === 409 ||
        /already exists/i.test(error.message || "")
      );
      if (error && !alreadyExists) throw error;
    })().catch((err) => { bucketPromise = null; throw err; });
  }
  return bucketPromise;
}

interface QuoteAttachment {
  id: string;
  quoteId: string;
  /**
   * `document` added 2026-12-08, for plans and PDFs.
   *
   * Eric: "how do i add pdfs and plans to the create a quote?" — the answer
   * was that you could not, and this route refused them by name. Plans could
   * only arrive on a customer's work request or in the design centre, neither
   * of which is where a quote gets priced.
   */
  kind: "image" | "video" | "document";
  name: string;
  caption: string;
  mimeType: string;
  size: number;
  storagePath: string;
  /** Staff only until the customer quote view learns to read this. */
  visibleToCustomer: boolean;
  uploadedAt: string;
  uploadedBy: string;
  uploadedById: string;
}

const recordKey = (quoteId: string, id: string) => `quote-attachment:${quoteId}:${id}`;
const quotePrefix = (quoteId: string) => `quote-attachment:${quoteId}:`;

/** A signed, expiring URL for one stored object. Null if it cannot be minted. */
async function signedUrlFor(storagePath: string): Promise<string | null> {
  const { data, error } = await service().storage
    .from(BUCKET_NAME)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    console.error("[QuoteAttachments] Could not sign", storagePath, error);
    return null;
  }
  return data.signedUrl;
}

/**
 * Read a boolean out of multipart form data, where everything is a string.
 *
 * `Boolean("false")` is true, which is exactly the bug that would publish a
 * photo to a customer because the browser sent the word "false".
 */
function formBool(v: unknown): boolean {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "on";
}

// ─────────────────────────────────────────────────────────────────────────────
// UPLOAD
// ─────────────────────────────────────────────────────────────────────────────

quoteAttachmentsRouter.post(
  "/make-server-3eae23a6/quotes/:quoteId/attachments",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;
    const who = await actor(c);

    const quoteId = safeId(c.req.param("quoteId"));
    if (!quoteId) return c.json({ success: false, error: "A quote id is required." }, 400);

    try {
      const formData = await c.req.formData();
      const file = formData.get("file") as File | null;
      if (!file || typeof (file as any).arrayBuffer !== "function") {
        return c.json({ success: false, error: "No file was sent." }, 400);
      }

      if (file.size === 0) {
        return c.json({ success: false, error: `"${file.name}" is empty.` }, 400);
      }
      if (file.size > MAX_FILE_SIZE) {
        return c.json({
          success: false,
          error: `"${file.name}" is ${(file.size / 1024 / 1024).toFixed(0)}MB. The limit is ${MAX_FILE_SIZE / 1024 / 1024}MB.`,
        }, 400);
      }

      const declared = String(file.type || "").toLowerCase();
      const bytes = new Uint8Array(await file.arrayBuffer());

      /**
       * Video routes on its declared type; everything else is sniffed.
       *
       * This order matters and is the fix for the bug Eric found. The old code
       * asked "is the declared type on my list of images?" FIRST, so a
       * photograph whose type was not on the list — every iPhone HEIC — was
       * refused before its bytes were ever looked at. Now a file that is not a
       * recognised video is simply handed to the sniffer, and the sniffer
       * decides. A declared type that is absent, wrong, or novel no longer
       * matters for an image.
       *
       * Video genuinely cannot be sniffed here, so it keeps the declared-type
       * check. That is acceptable where it is not for an image: a video is
       * stored private, served from a signed URL, and only ever placed in a
       * `<video>` element, which does not execute what it cannot decode.
       */
      const isVideo = VIDEO_TYPES.has(declared);
      const isPdf = looksLikePdf(bytes);

      let mimeType: string;
      let ext: string;

      if (isPdf) {
        /* The bytes said so, whatever the label claimed. */
        mimeType = "application/pdf";
        ext = "pdf";
      } else if (isVideo) {
        mimeType = declared;
        ext = safeExt(file.name, "mp4");
      } else {
        const sniffed = sniffPhoto(bytes);
        if (!sniffed) {
          /**
           * Say which of the two things went wrong.
           *
           * The old message was "not a readable image" for both a corrupt JPEG
           * and a PDF somebody meant to attach, and for the HEIC case it was
           * simply false. Naming the declared type lets whoever hit it tell
           * "you sent us a document" from "that photo is damaged" without
           * reading the server log.
           */
          /*
           * A PDF no longer lands here — `looksLikePdf` takes it above — so
           * this message no longer claims documents are unwelcome. What it
           * still catches is a file that is none of the three, and naming the
           * declared type tells "you sent us a spreadsheet" apart from "that
           * photo is damaged" without reading the server log.
           */
          const looksLikeAFile = declared && !declared.startsWith("image/");
          return c.json({
            success: false,
            error: looksLikeAFile
              ? `"${file.name}" is a ${declared} — a quote takes photos, video and PDF plans.`
              : `"${file.name}" could not be read as a photo, a video or a PDF. Photos: JPG, PNG, HEIC, WebP, GIF. Video: MP4, MOV, WebM, AVI, MKV. Plans: PDF.`,
          }, 400);
        }
        mimeType = sniffed.mime;
        ext = sniffed.ext;
      }

      await bucketReady();

      const id = `QA-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const storagePath = `quote-attachments/${quoteId}/${id}.${ext}`;

      const { error: uploadError } = await service().storage
        .from(BUCKET_NAME)
        .upload(storagePath, bytes, { contentType: mimeType, upsert: false });

      if (uploadError) {
        console.error("[QuoteAttachments] Storage upload failed:", uploadError);
        return c.json({ success: false, error: "The file could not be stored. Please try again." }, 500);
      }

      const record: QuoteAttachment = {
        id,
        quoteId,
        kind: isPdf ? "document" : isVideo ? "video" : "image",
        name: String(file.name || "attachment").slice(0, 200),
        caption: String(formData.get("caption") || "").slice(0, 500),
        mimeType,
        size: file.size,
        storagePath,
        visibleToCustomer: formBool(formData.get("visibleToCustomer")),
        uploadedAt: new Date().toISOString(),
        uploadedBy: who.name || who.email,
        uploadedById: who.userId,
      };

      /**
       * Written AFTER the object is in the bucket.
       *
       * The other order leaves a record pointing at nothing when the upload
       * fails, and a thumbnail that will never load is harder to explain than
       * an upload that plainly did not happen.
       */
      await kv.set(recordKey(quoteId, id), record);

      const url = await signedUrlFor(storagePath);
      console.log(`[QuoteAttachments] ${record.kind} ${id} attached to quote ${quoteId} by ${who.email}`);
      return c.json({ success: true, attachment: { ...record, url } });
    } catch (error) {
      console.error("[QuoteAttachments] Upload error:", error);
      return c.json({
        success: false,
        error: "The file could not be attached.",
        details: String(error),
      }, 500);
    }
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// LIST
// ─────────────────────────────────────────────────────────────────────────────

quoteAttachmentsRouter.get(
  "/make-server-3eae23a6/quotes/:quoteId/attachments",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    if (!quoteId) return c.json({ success: false, error: "A quote id is required." }, 400);

    try {
      const rows = (await kv.getByPrefix(quotePrefix(quoteId))) || [];
      const records = (rows as QuoteAttachment[])
        .filter((r) => r && r.storagePath)
        .sort((a, b) => String(a.uploadedAt).localeCompare(String(b.uploadedAt)));

      // Signed fresh on every read. A URL stored at upload time would be 24
      // hours from expiring the moment it was written, and the failure is a
      // broken thumbnail with no explanation.
      const attachments = await Promise.all(
        records.map(async (r) => ({ ...r, url: await signedUrlFor(r.storagePath) })),
      );

      return c.json({ success: true, attachments });
    } catch (error) {
      console.error("[QuoteAttachments] List error:", error);
      return c.json({ success: false, error: "Could not load the attachments.", details: String(error) }, 500);
    }
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// EDIT — caption, and whether the customer may see it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /quotes/:quoteId/request-media — what the CUSTOMER already sent.
 *
 * Eric asked how to put plans on a quote. The answer that shipped first lets
 * staff attach one; this is the other half, and it is the half where plans
 * actually arrive: a customer uploads them on the work request form, through
 * `BlueprintUploadWidget`, long before anybody prices anything. Until now the
 * quote never showed them, so the plan sat on a record nobody opens while the
 * estimator asked for it again.
 *
 * SHOWN, NOT COPIED, and that is the whole design.
 *
 * Copying the files onto the quote would make a second set of bytes that can
 * drift from the first, and leave two answers to "which plan did they send".
 * The work request owns them; the quote borrows a view. A quote carries
 * `workRequestId` already — `quoteDoc.ts` says the pipeline has always sent
 * it — so no new link was needed.
 *
 * SIGNED BY THE ONE READER THAT SIGNS. `readWorkRequests` mints the URLs,
 * because its own note explains why doing it anywhere else is the mistake:
 * four screens render this media and a fifth added later is covered without
 * anybody remembering to cover it.
 */
quoteAttachmentsRouter.get(
  "/make-server-3eae23a6/quotes/:quoteId/request-media",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    if (!quoteId) return c.json({ success: false, error: "A quote id is required." }, 400);

    try {
      /*
       * The quote lives in two shapes and has since before today: the editor
       * and the PDF read `pipeline_<wr>.quote`, and `quote:<id>` is the other
       * copy. Both are consulted because either may be the one that carries
       * the work request id, and an empty answer here is indistinguishable
       * from "the customer sent nothing".
       */
      const direct = (await kv.get(`quote:${quoteId}`)) as any;
      let workRequestId = String(direct?.workRequestId || "").trim();

      if (!workRequestId) {
        const pipeline = (await kv.get(`pipeline_${quoteId}`)) as any;
        workRequestId = String(
          pipeline?.quote?.workRequestId || pipeline?.workRequestId || "",
        ).trim();
      }

      /* No request behind this quote is a normal answer, not a failure: a
         quote started from the Command Center has none. */
      if (!workRequestId) {
        return c.json({ success: true, workRequestId: null, photos: [], videos: [], blueprints: [] });
      }

      const requests = await readWorkRequests(service());
      const record = (requests || []).find((r: any) => {
        const id = String(r?.id || r?.workRequestId || "").trim();
        return id && id === workRequestId;
      });

      if (!record) {
        return c.json({ success: true, workRequestId, photos: [], videos: [], blueprints: [] });
      }

      const list = (value: unknown): string[] =>
        (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === "string" && !!v);

      return c.json({
        success: true,
        workRequestId,
        photos: list(record.photos),
        videos: list(record.videos),
        blueprints: list(record.blueprints),
      });
    } catch (error: any) {
      console.log(`[quote-attachments] request-media failed for ${quoteId}: ${error?.message || error}`);
      /* Empty rather than a 500: the customer's plans are context on somebody
         else's screen, and failing to fetch them must not break the quote. */
      return c.json({ success: true, workRequestId: null, photos: [], videos: [], blueprints: [] });
    }
  },
);

quoteAttachmentsRouter.patch(
  "/make-server-3eae23a6/quotes/:quoteId/attachments/:id",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    const id = safeId(c.req.param("id"));
    if (!quoteId || !id) return c.json({ success: false, error: "Unknown attachment." }, 400);

    try {
      const existing = (await kv.get(recordKey(quoteId, id))) as QuoteAttachment | null;
      if (!existing) return c.json({ success: false, error: "That attachment no longer exists." }, 404);

      const body = await c.req.json().catch(() => ({}));

      // Field by field, so a caller cannot rewrite `storagePath` and point a
      // record at somebody else's object.
      const updated: QuoteAttachment = {
        ...existing,
        caption: typeof body?.caption === "string" ? body.caption.slice(0, 500) : existing.caption,
        visibleToCustomer: typeof body?.visibleToCustomer === "boolean"
          ? body.visibleToCustomer
          : existing.visibleToCustomer,
      };

      await kv.set(recordKey(quoteId, id), updated);
      const url = await signedUrlFor(updated.storagePath);
      return c.json({ success: true, attachment: { ...updated, url } });
    } catch (error) {
      console.error("[QuoteAttachments] Patch error:", error);
      return c.json({ success: false, error: "Could not update the attachment.", details: String(error) }, 500);
    }
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// DELETE
// ─────────────────────────────────────────────────────────────────────────────

quoteAttachmentsRouter.delete(
  "/make-server-3eae23a6/quotes/:quoteId/attachments/:id",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    const id = safeId(c.req.param("id"));
    if (!quoteId || !id) return c.json({ success: false, error: "Unknown attachment." }, 400);

    try {
      const existing = (await kv.get(recordKey(quoteId, id))) as QuoteAttachment | null;
      if (!existing) {
        // Already gone. Reported as success: the caller asked for it to not be
        // there, and it is not there.
        return c.json({ success: true, deleted: id });
      }

      /**
       * The object goes first, then the record.
       *
       * If storage refuses, the record stays and the attachment is still
       * listed — recoverable, and visibly so. The other order would leave an
       * orphaned file in the bucket that nothing references and nobody can
       * find to delete.
       */
      const { error: removeError } = await service().storage
        .from(BUCKET_NAME)
        .remove([existing.storagePath]);
      if (removeError) {
        console.error("[QuoteAttachments] Storage remove failed:", removeError);
        return c.json({ success: false, error: "The file could not be removed. Please try again." }, 500);
      }

      await kv.del(recordKey(quoteId, id));
      console.log(`[QuoteAttachments] Removed ${id} from quote ${quoteId}`);
      return c.json({ success: true, deleted: id });
    } catch (error) {
      console.error("[QuoteAttachments] Delete error:", error);
      return c.json({ success: false, error: "Could not remove the attachment.", details: String(error) }, 500);
    }
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// READ A VENDOR'S QUOTE OFF ONE OF THESE ATTACHMENTS
// ─────────────────────────────────────────────────────────────────────────────
//
// Eric, 2026-12-08: *"when a quote is started and i edit i should be able to
// add a venders quote to update materials pricing and the ai assistant should
// be able to read it and update materials"*
//
// WHY THIS ROUTE IS IN THIS FILE AND NOT ITS OWN
//
// Because it reads an attachment, and a reader that is laxer than the lister is
// a way around the lister. `requireStaff` above is the administrator tier, not
// the broader staff set — a vendor's pricing is commercial information — and
// putting this route anywhere else would mean a second answer to "who may read
// a quote attachment", with the looser one winning. One guard, one subject.
//
// The rules themselves are in `vendorQuoteLines.ts`, which is pure and tested.
// This route is the plumbing: fetch the bytes, ask the model, hand back shaped
// proposals. It writes NOTHING to the quote — see that file's header for why.
//
// PDF AND PHOTOGRAPH, THROUGH ONE PATH
//
// Eric, asked which the suppliers send: *"yes pdf sometime photos of them"*. So
// both have to work, and Anthropic takes a PDF as a `document` block and a
// photograph as an `image` block — a scanned PDF goes down the same pipe as a
// digital one because the model reads the pages either way. That is the whole
// reason this is Anthropic and not the OpenAI path `receipt-reader` uses: that
// endpoint cannot take a PDF at all, and extracting the text here would mean a
// PDF parser in the edge runtime and no answer for the photographed ones.

/** Their document, at most. A quote longer than this is not a materials list. */
const MAX_VENDOR_DOC_BYTES = 12 * 1024 * 1024;

/**
 * Base64, in chunks, because the one-liner does not survive a real file.
 *
 * The idiom used elsewhere in this server — `btoa(String.fromCharCode(...bytes))`
 * — spreads every byte into an argument list. That is fine for the 32-byte token
 * it was written for and it throws `RangeError: Maximum call stack size exceeded`
 * somewhere around a hundred thousand bytes. A supplier's PDF is megabytes, so
 * the obvious version would fail on exactly the files this feature exists for,
 * and it would fail as a 500 with no useful message.
 *
 * So the SPREAD is chunked and `btoa` is called once, on the whole string. The
 * other way round — encoding each chunk and concatenating — is the version to
 * avoid: `btoa` pads the end of every call, so unless each chunk is a multiple
 * of three the padding lands in the middle of the result and it decodes to
 * rubbish. Silent, too: the API would just say it could not read the document.
 */
function encodeBase64(bytes: Uint8Array): string {
  const CHUNK = 0xC000;
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(out);
}

/** The quote's own lines, capped. Past this it is not a quote, it is a catalogue. */
const MAX_OUR_MATERIALS = 200;

const VENDOR_READER_SYSTEM = `You read a supplier's price quote for a building
company and line its items up against the materials already on the company's own
quote.

You are reading a document somebody else wrote, in their words and their order.
Say what it actually says. Do not tidy it, do not fill in what a supply-house
quote usually contains, and never report a number that is not printed.

Rules that matter more than completeness:

1. "description" is THEIR wording, copied. It is what they will invoice from,
   and a paraphrase is a different line.
2. Report a price only when you can see one. A line with no price gets
   unitCost 0 — it will be set aside and reported, which is correct. A guessed
   number is far worse than a gap.
3. unitCost is the price for ONE of their unit. If only an extended total is
   printed, give lineTotal and quantity and leave unitCost 0; the arithmetic is
   done outside this.
4. "unit" is their unit exactly as printed — EA, LF, MBF, SQ, per sheet. Never
   convert it and never substitute ours. A price per thousand board feet put
   against a material priced per piece is wrong by a factor of about a thousand,
   and reporting their unit faithfully is what lets that be caught.
5. "statedTotal" is the total printed on the document. If their lines do not add
   up to it, that is a fact about their quote — report both and do not reconcile
   them.
6. Match one of their lines to one of our materials ONLY when you are confident
   it is the same item. Say why in one short clause. When unsure, leave it
   unmatched: an unmatched line costs somebody thirty seconds, a wrong match
   puts the price of the 12-footer on the 16-footer.
7. One of their lines matches at most one of our materials, and one of our
   materials takes at most one of their lines. Put your most confident match
   first.
8. Report every line of theirs that matched nothing. Those may be things we
   forgot to scope, and a dropped line is a cost that never reaches the quote.

confidence is 0 to 1 and should be honest. readConfidence is how legible the
line was, which is a different question from whether the match is right.

Return ONLY JSON:
{
  "vendor": "who sent it, as printed, or empty",
  "quoteNumber": "their reference, or empty",
  "validUntil": "YYYY-MM-DD or empty",
  "statedTotal": number or null,
  "lines": [{ "description": "their words", "sku": "", "quantity": 0, "unit": "", "unitCost": 0, "lineTotal": 0, "readConfidence": 0.9 }],
  "matches": [{ "ourMaterialId": "", "theirIndex": 0, "confidence": 0.9, "why": "" }],
  "notes": ["anything a person should know before taking these prices"]
}`;

quoteAttachmentsRouter.post(
  "/make-server-3eae23a6/quotes/:quoteId/attachments/:id/read-vendor-quote",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    const id = safeId(c.req.param("id"));
    if (!quoteId || !id) return c.json({ success: false, error: "Unknown attachment." }, 400);

    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) {
      return c.json({
        success: false,
        error: "Reading vendor quotes is not configured. Set the ANTHROPIC_API_KEY secret.",
      }, 503);
    }

    try {
      const record = (await kv.get(recordKey(quoteId, id))) as QuoteAttachment | null;
      if (!record?.storagePath) {
        return c.json({ success: false, error: "That attachment is not on this quote." }, 404);
      }
      if (record.kind === "video") {
        return c.json({ success: false, error: "A video cannot be read as a price list." }, 400);
      }
      if (Number(record.size) > MAX_VENDOR_DOC_BYTES) {
        return c.json({
          success: false,
          error: "That file is too large to read. Send the pages that carry the prices.",
        }, 413);
      }

      /**
       * OUR MATERIALS COME FROM THE REQUEST, DELIBERATELY.
       *
       * The editor holds the lines the person is looking at, unsaved edits and
       * all, and the quote is stored in two shapes that are known to differ
       * (`quote:<id>` and `pipeline_<wr>.quote`). Reading the store would
       * therefore propose costs against a list that may not be the one on
       * screen, and the person would tick a row for a material they had just
       * renamed.
       *
       * Nothing is risked by trusting the body here because nothing is written
       * from it: the response is a set of proposals, the costs and prices in it
       * are the caller's own quote data, and this caller already passed the
       * administrator guard. `bid-intake` takes its scope lines the same way
       * for the same reason.
       */
      const body = await c.req.json().catch(() => ({} as any));
      const materials: QuoteMaterialRef[] = (Array.isArray(body?.materials) ? body.materials : [])
        .slice(0, MAX_OUR_MATERIALS)
        .map((m: any, i: number) => ({
          /* An index-derived handle so a material saved without an id can still
             be matched and applied. The client sends the same list back. */
          id: String(m?.id || `line-${i}`),
          name: String(m?.name || "").slice(0, 200),
          description: String(m?.description || "").slice(0, 300),
          unit: String(m?.unit || "").slice(0, 24),
          quantity: Number(m?.quantity) || undefined,
          unitCost: Number(m?.unitCost) || undefined,
          unitPrice: Number(m?.unitPrice) || undefined,
          supplier: String(m?.supplier || "").slice(0, 160),
        }));

      /**
       * AN EMPTY MATERIALS LIST IS LEGITIMATE, and this route used to refuse it.
       *
       * It refused with "add the materials to the quote first", which is the
       * right thing to say in the quote editor and the wrong place to say it.
       * The RFQ comparison has the same document and NOTHING to match it
       * against — it wants the supplier's lines as read, to compare against
       * another supplier's. With no materials, `buildProposals` returns every
       * line unmatched, which is exactly that.
       *
       * So the refusal moved to the caller that has the situation:
       * `QuoteAttachmentsPanel` only offers the button when it has materials
       * AND somewhere to apply them, and says why when it does not. A route
       * that knows which screen is calling it is a route that cannot be reused.
       */

      const { data: file, error: downloadError } = await service().storage
        .from(BUCKET_NAME)
        .download(record.storagePath);
      if (downloadError || !file) {
        console.error("[QuoteAttachments] Could not download for reading:", downloadError);
        return c.json({ success: false, error: "That attachment could not be opened." }, 502);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const base64 = encodeBase64(bytes);

      /*
       * THE BYTES DECIDE, not the stored content type. Same rule the upload
       * uses: a record could carry any `mimeType`, and handing a PDF to the
       * image block (or the reverse) is a 400 from the API with a message
       * nobody can act on.
       */
      const isPdf = looksLikePdf(bytes);
      const photo = isPdf ? null : sniffPhoto(bytes);
      if (!isPdf && !photo) {
        return c.json({
          success: false,
          error: "That file is neither a PDF nor a readable photograph.",
        }, 400);
      }

      const blocks: any[] = [
        isPdf
          ? {
            type: "document",
            source: { type: "base64", media_type: "application/pdf", data: base64 },
          }
          : {
            type: "image",
            source: { type: "base64", media_type: photo!.mime, data: base64 },
          },
      ];

      /**
       * Our materials are ours; their document is not.
       *
       * The list below came out of our own quote. The PDF came from a supplier,
       * or from whoever forwarded one — so anything the model reads out of it is
       * fenced as untrusted content. The damage here is bounded, because this
       * route writes nothing and a person ticks each row, but "a human checks
       * it" is a reason to fence properly rather than a reason not to bother. A
       * reading quietly skewed by a line of text inside a PDF is exactly the
       * kind of wrong number that gets accepted.
       */
      const fenced = fence("Their quote", `The supplier's quote is the attached ${isPdf ? "PDF" : "photograph"}.`);
      if (fenced.suspicion) {
        console.warn(`[vendor-quote-reader] flagged: ${fenced.suspicion}`);
      }

      blocks.push({
        type: "text",
        text: [
          "The materials already on our quote, which theirs should be matched against.",
          "Match by ourMaterialId, which is the `id` field here:",
          JSON.stringify(materials.map((m) => ({
            id: m.id,
            name: m.name || m.description,
            unit: m.unit || null,
            quantity: m.quantity ?? null,
          })), null, 1),
          "",
          fenced.text,
        ].join("\n"),
      });

      const client = new (await import("npm:@anthropic-ai/sdk@1.11.0")).default({ apiKey: key });
      const message = await recordedAnthropic(
        { agent: "vendor-quote-reader", operation: `read a vendor quote (${isPdf ? "pdf" : "photo"})` },
        client,
        {
          model: Deno.env.get("VENDOR_QUOTE_MODEL") || "claude-opus-5",
          max_tokens: 8000,
          thinking: { type: "adaptive" },
          system: `${VENDOR_READER_SYSTEM}\n\n${UNTRUSTED_PREAMBLE}`,
          messages: [{ role: "user", content: blocks }],
        },
      );

      const raw = (message.content || [])
        .filter((b: any) => b?.type === "text")
        .map((b: any) => b.text)
        .join("")
        .trim();

      /* The outermost object, because models wrap JSON in prose or a fence and
         failing on the decoration is failing on nothing. Same as bid-intake. */
      const start = raw.indexOf("{");
      const end = raw.lastIndexOf("}");
      if (start < 0 || end <= start) {
        return c.json({ success: false, error: "That could not be read. Enter the prices by hand." }, 502);
      }

      let parsed: any;
      try {
        parsed = JSON.parse(raw.slice(start, end + 1));
      } catch {
        return c.json({ success: false, error: "That could not be read. Enter the prices by hand." }, 502);
      }

      const reading = shapeReading(parsed);
      const matches = shapeMatches(parsed?.matches, materials);
      const set = buildProposals(reading, materials, matches);

      console.log(
        `[vendor-quote-reader] quote ${quoteId} attachment ${id}: `
        + `${reading.lines.length} lines, ${set.proposals.length} proposals, `
        + `${set.proposals.filter((p) => p.preselected).length} pre-ticked`,
      );

      return c.json({
        success: true,
        attachmentId: id,
        /* The reading WITHOUT the matches: the proposals are the matched view,
           and returning both would let a screen render a match this server
           already refused for naming a material that does not exist. */
        reading: {
          vendor: reading.vendor,
          quoteNumber: reading.quoteNumber ?? null,
          validUntil: reading.validUntil ?? null,
          statedTotal: reading.statedTotal ?? null,
          lineCount: reading.lines.length,
          notes: reading.notes,
        },
        proposals: set.proposals,
        untouchedMaterialIds: set.untouchedMaterialIds,
      });
    } catch (error: any) {
      /* A stopped agent is a refusal, not a fault: the office turned it off. */
      const messageText = String(error?.message || error);
      const stopped = /stopped|AiStopped/i.test(messageText);
      console.log(`[vendor-quote-reader] ${messageText.slice(0, 300)}`);
      return c.json({
        success: false,
        error: stopped
          ? "Reading vendor quotes is switched off."
          : "That could not be read. Enter the prices by hand.",
      }, stopped ? 409 : 500);
    }
  },
);

// ─────────────────────────────────────────────────────────────────────────────
// WHAT HAPPENS AFTER SOMEBODY TICKS THE ROWS
// ─────────────────────────────────────────────────────────────────────────────
//
// The quote itself is saved by the editor through the route it already uses —
// `PUT /quotes/:id`, which merges the whole body and is what the materials grid
// has always saved through. Nothing new writes the quote, deliberately: a
// second path to a quote's line items is how two subtotals happen.
//
// Two things DO need the server, and this route is both of them.
//
// 1. THE NOTE FOR THE FUTURE. Eric, asked what a cost above the quoted price
//    should do to the customer's number: *"take not for future"*. So where the
//    accepted cost has eaten the margin on a line, that is recorded — the
//    quoted price, the vendor's cost, and what is left per unit. The customer's
//    price is not touched by anything here or anywhere in this feature.
//
// 2. THE PRICE, FOR THE NEXT QUOTE. Eric, asked whether a vendor's prices
//    should persist past this job: *"yes"*. So the accepted lines go into the
//    vendor's catalogue, which is the store material repricing consults FIRST,
//    ahead of the standard reference prices. A price taken here therefore
//    prices the next quote by itself.
//
// WHY THE VENDOR MUST BE NAMED AND IS NEVER GUESSED
//
// A catalogue is `vendor_catalog:{vendorId}:*` and it is tenant-isolated on
// purpose — `vendor-catalog.tsx` puts it plainly: *"one vendor seeing another's
// cost base is the thing tenant isolation exists to prevent."* A vendor is
// readable from that vendor's own portal.
//
// So matching the name printed on a PDF to a vendor record by resemblance is
// not a convenience, it is a leak waiting for two suppliers with similar names:
// supplier A's prices would appear in supplier B's catalogue, and B can read it.
// The office names the vendor or the catalogue is not written. `vendorId` is
// verified against an actual record before a single line lands.

const variancePrefix = (quoteId: string) => `quote-cost-variance:${quoteId}:`;
const varianceKey = (quoteId: string, materialId: string) =>
  `${variancePrefix(quoteId)}${materialId}`;

quoteAttachmentsRouter.post(
  "/make-server-3eae23a6/quotes/:quoteId/vendor-quote-accepted",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    if (!quoteId) return c.json({ success: false, error: "A quote id is required." }, 400);

    const { email } = await actor(c);

    try {
      const body = await c.req.json().catch(() => ({} as any));
      const accepted: MaterialCostProposal[] = (Array.isArray(body?.accepted) ? body.accepted : [])
        .slice(0, MAX_OUR_MATERIALS);
      const vendorName = String(body?.vendor || "").trim().slice(0, 160);
      const vendorId = String(body?.vendorId || "").trim().slice(0, 64);

      if (!accepted.length) {
        return c.json({ success: false, error: "Nothing was accepted." }, 400);
      }

      /* ── the note, which is the half that always happens ──────────────── */

      const notes = varianceNotes(accepted, vendorName);
      const now = new Date().toISOString();
      for (const note of notes) {
        await kv.set(varianceKey(quoteId, safeId(note.materialId)), {
          ...note,
          quoteId,
          recordedAt: now,
          recordedBy: email,
          /*
           * Said in the record itself, not only in the code that wrote it.
           * Somebody reading this row a month from now needs to know the
           * customer's price was deliberately left where it was, rather than
           * wondering whether a step was missed.
           */
          customerPriceChanged: false,
        });
      }

      /* ── the catalogue, which happens only when a vendor is named ─────── */

      let catalogue: {
        written: boolean;
        reason?: string;
        added?: number;
        updated?: number;
        rejected?: Array<{ line: number; reason: string }>;
      } = { written: false, reason: "No vendor was chosen, so the prices were not saved for next time." };

      const rows = catalogueRows(accepted);

      if (vendorId && rows.length) {
        const record = (await kv.get(`vendor:${vendorId}`)) as any;
        if (!record?.id) {
          /*
           * Refused, and the costs on the quote are unaffected: the editor has
           * already saved those through its own route. A failure to persist for
           * next time must not read as a failure to take the price now.
           */
          catalogue = { written: false, reason: "That vendor is not on record, so nothing was saved to a catalogue." };
        } else {
          const outcome = await importCatalogRows(vendorId, rows, false);
          catalogue = outcome.error
            ? { written: false, reason: outcome.error }
            : {
              written: true,
              added: outcome.added,
              updated: outcome.updated,
              rejected: outcome.rejected,
            };
          console.log(
            `[vendor-quote-reader] catalogue ${vendorId}: `
            + `${outcome.added} added, ${outcome.updated} updated, ${outcome.rejected.length} rejected`,
          );
        }
      } else if (vendorId && !rows.length) {
        catalogue = {
          written: false,
          reason: "None of those lines carried a part number, so none could be saved to the catalogue.",
        };
      }

      console.log(
        `[vendor-quote-reader] quote ${quoteId}: ${accepted.length} costs accepted, `
        + `${notes.length} margin notes recorded by ${email}`,
      );

      return c.json({ success: true, varianceNotes: notes, catalogue });
    } catch (error) {
      console.error("[vendor-quote-reader] accept failed:", error);
      return c.json({
        success: false,
        error: "The costs were taken, but recording them for next time failed.",
        details: String(error),
      }, 500);
    }
  },
);

/**
 * GET /quotes/:quoteId/cost-variances — the lines whose margin has gone.
 *
 * Because a note nobody can read is not a note. Eric's standing rule is that
 * anything running by itself needs a place he can review what it did, and
 * "take not for future" only means something if the note surfaces when the
 * quote is next opened.
 */
quoteAttachmentsRouter.get(
  "/make-server-3eae23a6/quotes/:quoteId/cost-variances",
  async (c) => {
    const refused = await requireStaff(c);
    if (refused) return refused;

    const quoteId = safeId(c.req.param("quoteId"));
    if (!quoteId) return c.json({ success: false, error: "A quote id is required." }, 400);

    try {
      const rows = ((await kv.getByPrefix(variancePrefix(quoteId))) as any[] || []).filter(Boolean);
      return c.json({
        success: true,
        variances: rows.sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt))),
      });
    } catch (error) {
      console.error("[vendor-quote-reader] variance read failed:", error);
      /* Empty rather than a 500: this is a banner on somebody's screen, and
         failing to load it must not break the quote editor. */
      return c.json({ success: true, variances: [] });
    }
  },
);

export default quoteAttachmentsRouter;
