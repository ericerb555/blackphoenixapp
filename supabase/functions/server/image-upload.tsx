/**
 * Image Upload API — moves base64 images out of localStorage into Storage.
 *
 * Logos and brand assets must display forever, so this uses a PUBLIC bucket and
 * returns permanent public URLs (unlike media-library's 24h signed URLs).
 *
 * ENDPOINTS:
 * - POST /make-server-3eae23a6/images/upload       → JSON { dataUrl, folder? } (base64 data URL)
 * - POST /make-server-3eae23a6/images/upload-file  → multipart/form-data { file, folder? }
 *
 * STORAGE:
 * - Bucket: make-57095a78-images (public)
 */
import { Hono } from "npm:hono@4.13.19";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import { requireStaffOn } from "./requireStaff.ts";
import { sniffImage } from "./imageSniff.ts";
/* `storage://bucket/path` for anything private — the shape the signer reads. */
import { storageRef } from "./mediaSigning.ts";

const imageUploadRouter = new Hono();

// Uploads run under the service role, which means this router can write into
// storage with no restriction at all. Left on the signed-in default, any account
// that can be created from the public signup page could fill the project's
// storage with anything it liked, under our name. Staff-only.
//
// Nothing customer-facing is affected: the client uploads through `/media/upload`
// and `/gallery/upload`, never through this router, which is why it could sit
// unmounted this long without anybody noticing it was missing.
// Scoped to this router's own paths, never `use("*")` — mounted at `/`, a
// wildcard here runs on every request the server gets. See `requireStaffOn`.
imageUploadRouter.use("*", requireStaffOn([
  "/make-server-3eae23a6/images/upload",
  "/make-server-3eae23a6/images/upload-file",
]));

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const BUCKET_NAME = "make-57095a78-images";

/**
 * The private sibling, for folders that must never be world-readable.
 *
 * WHY THIS ROUTE NEEDED ONE. The header above is honest about what this is:
 * a PUBLIC bucket with permanent URLs, so logos and brand assets display for
 * ever. The trouble is that the destination was decided entirely by a string
 * the caller passed, so `JobDetail` asking for folder `job-receipts` put
 * photographs of receipts in it — proved by request on 2026-12-07, HTTP 200
 * and 1.8MB of JPEG with no credentials sent at all.
 *
 * A receipt names a supplier, an amount and a date, and usually more of the
 * paper than anybody meant to capture. It is not a logo, and the difference
 * cannot be left to whoever types the folder name next.
 */
const PRIVATE_BUCKET = "make-57095a78-private";

/**
 * Folders that go to the private bucket, listed rather than inferred.
 *
 * AN ALLOWLIST OF PRIVATE, not a denylist of public, because the two fail in
 * opposite directions. Forget to add a folder here and it goes to the public
 * bucket — which is exactly how receipts ended up there — so the entries that
 * matter are named, and anything genuinely new that holds customer or
 * financial material belongs on this list before its first upload.
 */
const PRIVATE_FOLDERS: ReadonlySet<string> = new Set([
  "job-receipts",
  "job-notes",
]);

/** Which bucket a folder belongs in. The whole decision, in one place. */
function bucketFor(folder: string): { bucket: string; isPrivate: boolean } {
  const head = sanitizeFolder(folder).split("/")[0];
  const isPrivate = PRIVATE_FOLDERS.has(head);
  return { bucket: isPrivate ? PRIVATE_BUCKET : BUCKET_NAME, isPrivate };
}
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB per image is plenty for logos/photos

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

// Idempotently ensure the public bucket exists — LAZILY (on first upload), not
// at module load. Running storage network calls at import time slows cold-start
// and can fail the deploy health-check (surfacing as deploy 409s).
const bucketReadiness = new Map<string, Promise<void>>();
function ensureBucket(name: string = BUCKET_NAME, isPrivate = false): Promise<void> {
  let bucketReady = bucketReadiness.get(name) ?? null;
  if (!bucketReady) {
    bucketReady = (async () => {
      try {
        const { data: buckets } = await supabase.storage.listBuckets();
        const exists = buckets?.some((b) => b.name === name);
        if (!exists) {
          const { error } = await supabase.storage.createBucket(name, {
            /* The one setting that must not be got wrong: a private folder
               creating a public bucket would reopen the hole this closes. */
            public: !isPrivate,
            fileSizeLimit: MAX_FILE_SIZE,
          });
          // A concurrent request (or a prior run) may have created it first —
          // "already exists" (409) is not a real failure; the bucket is ready.
          const alreadyExists =
            error &&
            ((error as any).statusCode === "409" ||
              (error as any).status === 409 ||
              /already exists/i.test(error.message || ""));
          if (error && !alreadyExists) {
            console.error(`❌ [ImageUpload] Failed to create bucket ${name}:`, error);
            bucketReadiness.delete(name); // allow retry on next upload
            throw error;
          }
        }
        console.log(`✅ [ImageUpload] Bucket ready: ${name}`);
      } catch (error) {
        // Treat "already exists" as success even if it bubbled up here.
        if (/already exists/i.test((error as any)?.message || "")) {
          console.log(`✅ [ImageUpload] Bucket already exists: ${name}`);
          return;
        }
        console.error(`❌ [ImageUpload] Error initializing bucket ${name}:`, error);
        bucketReadiness.delete(name);
        throw error;
      }
    })();
    bucketReadiness.set(name, bucketReady);
  }
  return bucketReady;
}

function sanitizeFolder(folder?: string | null): string {
  if (!folder) return "misc";
  return folder.replace(/[^a-zA-Z0-9/_-]/g, "-").replace(/^\/+|\/+$/g, "") || "misc";
}

function storagePath(folder: string, ext: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const rand = Math.random().toString(36).substring(2, 12);
  return `${sanitizeFolder(folder)}/${y}/${m}/${Date.now()}-${rand}.${ext}`;
}

/**
 * Parse a data URL into { mime, bytes }. Returns null if not a data URL.
 */
function parseDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  const mime = match[1];
  const b64 = match[2];
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { mime, bytes };
}

/**
 * What this file actually is, rather than what it was labelled.
 *
 * `uploadBytes` took the caller’s `mime` and wrote it onto the stored object
 * as its Content-Type, falling back to a `.png` extension for anything it did
 * not recognise. Since this bucket is PUBLIC, a file labelled `text/html` was
 * stored and then served as HTML from our own origin — stored cross-site
 * scripting, reachable by anybody the link was given to.
 *
 * Staff-only is a real mitigation and it is not the same as a check. A member
 * of staff uploading a file a customer sent them is the ordinary case.
 *
 * SVG stays allowed here, deliberately and unlike the vendor path: these are
 * brand assets a member of staff chose, and a logo is very often an SVG. It
 * has to genuinely look like one, so a script cannot arrive wearing the label.
 */
function resolveType(bytes: Uint8Array, claimed: string): { mime: string; ext: string } | null {
  const sniffed = sniffImage(bytes);
  if (sniffed) return sniffed;

  // GIF, BMP and TIFF are in the extension table but not in the sniffer.
  // Checked by their own signatures rather than waved through.
  const b = bytes;
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    return { mime: "image/gif", ext: "gif" };
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) {
    return { mime: "image/bmp", ext: "bmp" };
  }
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d))) {
    return { mime: "image/tiff", ext: "tiff" };
  }

  if (String(claimed) === "image/svg+xml") {
    // Text, so there is no signature — it has to read as SVG within its first
    // kilobyte, which a script with an SVG label will not.
    const head = new TextDecoder().decode(b.slice(0, 1024)).toLowerCase();
    if (head.includes("<svg")) return { mime: "image/svg+xml", ext: "svg" };
  }

  return null;
}

async function uploadBytes(bytes: Uint8Array, mime: string, folder: string): Promise<string> {
  const kind = resolveType(bytes, mime);
  if (!kind) {
    throw new Error("That file is not an image this server will store.");
  }
  const { bucket, isPrivate } = bucketFor(folder);
  await ensureBucket(bucket, isPrivate);
  const path = storagePath(folder, kind.ext);
  const { error } = await supabase.storage
    .from(bucket)
    // The type the BYTES say, never the one the caller sent.
    .upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);

  /*
   * A PRIVATE UPLOAD RETURNS AN IDENTIFIER, NOT A LINK.
   *
   * `storage://bucket/path` is what `mediaSigning.parseStoredMedia` already
   * understands, and the read path mints a one-hour signed URL from it. The
   * caller stores whatever comes back either way, so nothing downstream has
   * to know which bucket it landed in — which is the same trick that let the
   * project-photo buckets go private without migrating thousands of records.
   */
  if (isPrivate) return storageRef(bucket, path);

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

/**
 * POST /images/upload — base64 data URL in JSON. Best for migrating existing
 * localStorage images and for small client uploads.
 */
imageUploadRouter.post("/make-server-3eae23a6/images/upload", async (c) => {
  try {
    const { dataUrl, folder } = await c.req.json();
    if (!dataUrl || typeof dataUrl !== "string") {
      return c.json({ success: false, error: "Missing dataUrl" }, 400);
    }
    // If it's already a URL (not base64), just return it — nothing to migrate.
    if (/^https?:\/\//.test(dataUrl)) {
      return c.json({ success: true, url: dataUrl, alreadyUrl: true });
    }
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
      return c.json({ success: false, error: "Value is not a base64 data URL" }, 400);
    }
    if (parsed.bytes.length > MAX_FILE_SIZE) {
      return c.json({ success: false, error: `Image exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB` }, 400);
    }
    const url = await uploadBytes(parsed.bytes, parsed.mime, folder);
    return c.json({ success: true, url });
  } catch (error) {
    console.error("[ImageUpload] upload error:", error);
    return c.json({ success: false, error: `Image upload failed: ${error}` }, 500);
  }
});

/**
 * POST /images/upload-file — multipart file upload.
 */
imageUploadRouter.post("/make-server-3eae23a6/images/upload-file", async (c) => {
  try {
    const form = await c.req.formData();
    const file = form.get("file") as File | null;
    const folder = form.get("folder") as string | null;
    if (!file) return c.json({ success: false, error: "No file provided" }, 400);
    if (file.size > MAX_FILE_SIZE) {
      return c.json({ success: false, error: `Image exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB` }, 400);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const url = await uploadBytes(bytes, file.type || "image/png", folder);
    return c.json({ success: true, url });
  } catch (error) {
    console.error("[ImageUpload] upload-file error:", error);
    return c.json({ success: false, error: `Image upload failed: ${error}` }, 500);
  }
});

export { imageUploadRouter };
export default imageUploadRouter;
