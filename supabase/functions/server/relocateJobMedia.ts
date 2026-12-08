/**
 * ONE-SHOT: move the job receipts that were uploaded to a public bucket.
 *
 * TEMPORARY. This file exists to run once and then be deleted, and the commit
 * that removes it should follow the one that added it within the day. If you
 * are reading this a week later, check the flag below and delete this.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT IS FIXING
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `image-upload.tsx` chose its bucket from a string the caller passed, so
 * `JobDetail` asking for folder `job-receipts` put photographs of receipts in
 * `make-57095a78-images` — a bucket whose own header explains it is PUBLIC so
 * that company logos display for ever. Proved by request on 2026-12-07:
 * HTTP 200, image/jpeg, 1,875,134 bytes, with no credentials sent at all.
 *
 * New uploads already go to `make-57095a78-private`. These are the nine that
 * were written before that changed — seven receipts and two note photographs.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY IT IS SAFE TO MOVE THEM, WHICH IT WAS NOT BEFORE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Job records hold full PUBLIC urls naming the old bucket. `MOVED_FROM_PUBLIC`
 * in `mediaSigning.ts` now rewrites that bucket to the private one when the
 * path begins `job-receipts/` or `job-notes/`, so a stored URL resolves to
 * wherever the object actually is. That shipped and deployed BEFORE this ran;
 * the other order would have 404'd every historical receipt.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY A ONE-SHOT AND NOT A ROUTE
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A route that bulk-deletes storage objects is a capability this codebase
 * should not grow, however briefly, and an owner-gated one would need somebody
 * signed in to press it. A secret-gated one means a credential being handled
 * and pasted. So: no endpoint, no secret, guarded by a flag in the store, and
 * removed once it has run.
 *
 * COPY, VERIFY, THEN DELETE — in that order, per object. A copy that cannot be
 * read back leaves the original exactly where it is. Progress is per object
 * and the flag is only set when every one is done, so a cold start killed
 * half-way resumes rather than losing anything: the upload is an upsert and
 * the delete only follows a verified copy.
 */
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
import * as kv from "./kv_store.tsx";

const PUBLIC_BUCKET = "make-57095a78-images";
const PRIVATE_BUCKET = "make-57095a78-private";

/** Only these. Logos and website images stay in the public bucket. */
const PREFIXES = ["job-receipts/", "job-notes/"] as const;

/**
 * Set only when every object has moved.
 *
 * Versioned, so a later relocation of something else is its own flag rather
 * than a reused one that silently skips.
 */
const DONE_FLAG = "media:relocate:job-private:v1";

function admin() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );
}

async function listTargets(sb: any): Promise<string[]> {
  const found: string[] = [];
  for (const prefix of PREFIXES) {
    /* Storage lists one directory at a time, and these are nested by
       year/month, so the walk is explicit rather than recursive-by-luck. */
    const { data: years } = await sb.storage.from(PUBLIC_BUCKET)
      .list(prefix.replace(/\/$/, ""), { limit: 100 });
    for (const year of years ?? []) {
      if (!year?.name) continue;
      const { data: months } = await sb.storage.from(PUBLIC_BUCKET)
        .list(`${prefix}${year.name}`, { limit: 100 });
      for (const month of months ?? []) {
        if (!month?.name) continue;
        const dir = `${prefix}${year.name}/${month.name}`;
        const { data: files } = await sb.storage.from(PUBLIC_BUCKET)
          .list(dir, { limit: 1000 });
        for (const file of files ?? []) {
          /* A directory entry has no id; a real object does. */
          if (file?.name && file?.id) found.push(`${dir}/${file.name}`);
        }
      }
    }
  }
  return found;
}

export interface RelocationReport {
  ran: boolean;
  moved: string[];
  failed: Array<{ path: string; why: string }>;
  alreadyDone?: boolean;
}

/**
 * Moves what is left and records that it did. Never throws: a failure here
 * must not take down the request that happened to trigger it.
 */
export async function relocateJobMediaOnce(): Promise<RelocationReport> {
  const report: RelocationReport = { ran: false, moved: [], failed: [] };
  try {
    if (await kv.get(DONE_FLAG)) return { ...report, alreadyDone: true };

    const sb = admin();
    const targets = await listTargets(sb);
    if (targets.length === 0) {
      await kv.set(DONE_FLAG, { at: new Date().toISOString(), moved: 0, note: "nothing to move" });
      return { ...report, ran: true };
    }

    console.log(`[relocate-job-media] ${targets.length} object(s) to move out of the public bucket`);

    for (const path of targets) {
      try {
        const { data: blob, error: readErr } = await sb.storage.from(PUBLIC_BUCKET).download(path);
        if (readErr || !blob) throw new Error(`could not read the original: ${readErr?.message ?? "no body"}`);
        const original = blob.size;

        const { error: writeErr } = await sb.storage.from(PRIVATE_BUCKET)
          .upload(path, blob, { upsert: true, contentType: blob.type || undefined });
        if (writeErr) throw new Error(`could not write the private copy: ${writeErr.message}`);

        /* VERIFIED BY READING IT BACK, not by trusting the write. A copy that
           cannot be read is worse than no copy, because the delete below would
           then destroy the only one. */
        const { data: check, error: checkErr } = await sb.storage.from(PRIVATE_BUCKET).download(path);
        if (checkErr || !check) throw new Error(`the private copy could not be read back: ${checkErr?.message ?? "no body"}`);
        if (check.size !== original) {
          throw new Error(`the private copy is ${check.size} bytes against ${original}`);
        }

        const { error: delErr } = await sb.storage.from(PUBLIC_BUCKET).remove([path]);
        if (delErr) throw new Error(`copied, but the public original could not be removed: ${delErr.message}`);

        report.moved.push(path);
        console.log(`[relocate-job-media] moved ${path} (${original} bytes)`);
      } catch (e: any) {
        const why = String(e?.message ?? e);
        report.failed.push({ path, why });
        console.log(`[relocate-job-media] FAILED ${path}: ${why}`);
      }
    }

    report.ran = true;

    /* The flag only when everything moved, so a partial run is retried rather
       than remembered as finished. */
    if (report.failed.length === 0) {
      await kv.set(DONE_FLAG, {
        at: new Date().toISOString(),
        moved: report.moved.length,
        paths: report.moved,
      });
      console.log(`[relocate-job-media] done: ${report.moved.length} moved, flag set`);
    } else {
      console.log(
        `[relocate-job-media] ${report.moved.length} moved, ${report.failed.length} failed — `
        + 'flag NOT set, so the next cold start tries again',
      );
    }
    return report;
  } catch (e: any) {
    console.log(`[relocate-job-media] could not run: ${e?.message ?? e}`);
    return report;
  }
}
