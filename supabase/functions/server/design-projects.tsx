/**
 * Design Projects — server-side persistence & versioning for Design Studio Pro.
 *
 * Floor plans were previously stored only in the browser's localStorage, which
 * meant a project could not follow a user across devices and had no history. This
 * module persists each project in the KV store and captures an immutable snapshot
 * (a "version") on every save, so users can browse and restore prior states.
 *
 * KV layout:
 *   design_project:{ownerKey}:{id}          → current project record (source of truth)
 *   design_version:{id}:{versionId}         → an immutable snapshot of the project
 *
 * ownerKey isolates projects per user (e.g. "customer_user-123"). It is derived
 * on the frontend from the same UserContext used by userStorageManager.
 *
 * Routes are registered with full "/make-server-3eae23a6/design-projects" prefixes
 * and the router is mounted at "/" in index.tsx (same convention as plansRouter).
 */

import { Hono } from 'npm:hono@4.13.19';
import { cors } from 'npm:hono@4.13.19/cors';
import { createClient } from 'npm:@supabase/supabase-js@2.39.7';
import * as kv from './kv_store.tsx';
/* Both records, one writer. See quoteStore.ts. */
import { writeQuote } from "./quoteStore.ts";
import { trustedRole } from './trustedRole.ts';

const designProjectsRouter = new Hono();

designProjectsRouter.use('*', cors({
  origin: '*',
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
}));

// ─── helpers ──────────────────────────────────────────────────────────────────

const PROJECT_PREFIX = (ownerKey: string) => `design_project:${ownerKey}:`;
const PROJECT_KEY = (ownerKey: string, id: string) => `design_project:${ownerKey}:${id}`;
const VERSION_PREFIX = (id: string) => `design_version:${id}:`;
const VERSION_KEY = (id: string, versionId: string) => `design_version:${id}:${versionId}`;

const MAX_VERSIONS = 30; // keep the most recent N snapshots per project

/* ── site photos attached to a project ──────────────────────────────────────
 *
 * WHY THESE EXIST
 *
 * Photos were never part of a saved deck. The save payload carried the model,
 * the site, the loads and the takeoff, and nothing else — so a folder of site
 * photos opened in the designer lived only as `File` objects in the browser's
 * memory, read straight off the machine. Closing the deck, or saving it and
 * starting another, dropped them. Reopening the project could not bring them
 * back because they had never been written anywhere. Reported as "I added
 * photos to the saved deck and now they are not there", which is exactly what
 * happened.
 *
 * These live in a private bucket rather than in the project record because a
 * job's photographs are megabytes and the record is read on every list.
 */
const PHOTO_BUCKET = 'make-3eae23a6-design-photos';
const PHOTOS_KEY = (ownerKey: string, id: string) => `design_photos:${ownerKey}:${id}`;
const MAX_PHOTOS_PER_PROJECT = 60;
const MAX_PHOTO_BYTES = 12 * 1024 * 1024; // a phone photo, generously
const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png',
  'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif',
};

function service() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
}

/**
 * The person asking, or null.
 *
 * The anon key is a valid JWT and every visitor's browser carries one, so it
 * reaches these routes. It resolves to no user, which is the point: photographs
 * of a customer's house are not public, and "has a token" is not the same
 * question as "is somebody".
 */
/* ── who may touch a design ───────────────────────────────────────────────
 *
 * WHAT WAS WRONG
 *
 * Nothing guarded these routes at all. The owner of a project was read from a
 * query parameter — `?owner=decks` — and `decks` is a constant compiled into
 * the shipped JavaScript. The anon key is in there too. So anyone at all could
 * list every saved design, open any of them, overwrite one, or delete the lot,
 * without an account and without being anybody.
 *
 * That is every deck, kitchen, bathroom and elevation the company has drawn,
 * along with the customer each is linked to.
 *
 * THE RULE NOW
 *
 * Designs are internal. Staff reach any owner key, because `decks` and `shared`
 * are company-wide pools rather than one person's folder — which is what the
 * data actually is: five projects across two shared keys and no per-user key in
 * use anywhere.
 *
 * Anyone else signed in reaches only a key that is demonstrably theirs, and the
 * shared pools are never theirs. Customers do not come through here at all;
 * their view of a design arrives through `design-links`, which has always had
 * its own checks.
 */
const DESIGN_STAFF_ROLES = new Set([
  'owner', 'platform_owner', 'business_owner', 'admin', 'master_admin',
  'super_admin', 'superadmin', 'management', 'staff', 'employee',
  'project_manager', 'estimator', 'office',
]);

/** Company-wide pools. Never one person's, so never reachable by a guest. */
const SHARED_OWNER_KEYS = new Set(['decks', 'shared']);

function platformOwners(): string[] {
  return [
    'ericerb555@proton.me',
    ...(Deno.env.get('PLATFORM_OWNER_EMAILS') || '')
      .split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  ];
}

function isDesignStaff(user: any): boolean {
  if (!user?.id) return false;
  if (platformOwners().includes(String(user.email || '').toLowerCase())) return true;
  return DESIGN_STAFF_ROLES.has(trustedRole(user));
}

/**
 * The owner key this person is allowed to act on.
 *
 * Staff get whatever they asked for. Everybody else gets their own key
 * regardless of what they asked for — not an error, because arguing with a
 * caller about a key they should not have named is less safe than simply
 * answering about theirs.
 */
function permittedOwnerKey(user: any, requested: string): string | null {
  const asked = String(requested || '').trim() || 'shared';
  if (isDesignStaff(user)) return asked;
  if (SHARED_OWNER_KEYS.has(asked)) return null;
  const id = String(user.id);
  return asked.endsWith(id) && asked.length > id.length ? asked : null;
}

async function designActor(c: any) {
  const token = String(c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const { data, error } = await service().auth.getUser(token);
    return error || !data?.user ? null : data.user;
  } catch { return null; }
}

async function ensurePhotoBucket(sb: any) {
  const { data: buckets } = await sb.storage.listBuckets();
  if (!(buckets || []).some((b: any) => b.name === PHOTO_BUCKET)) {
    await sb.storage.createBucket(PHOTO_BUCKET, { public: false });
  }
}

function genId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
}

// ── Video ─────────────────────────────────────────────────────────────────────
//
// Video does not travel the road photographs travel. A photo is base64-encoded
// into the JSON body, which is fine at twelve megabytes and would simply fail
// at two hundred — the encoding alone adds a third, and the body has to be held
// in memory twice on the way through. So a video is uploaded straight to
// storage by the browser against a short-lived signed URL, and the server is
// told about it afterwards.
//
// That split is why there are two routes rather than one, and why the second
// one verifies rather than believes: the confirm step reads the object back out
// of storage and records the size it actually found, so a client claiming a
// four-megabyte upload of a four-hundred-megabyte file does not get to write
// the number down.

const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // Eric's ceiling: ~2 minutes of phone video
const MAX_VIDEOS_PER_PROJECT = 12;

const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  // What phones actually produce. An iPhone sends video/quicktime; Android
  // sends mp4 and occasionally 3gpp.
  'video/3gpp': '3gp', 'video/x-m4v': 'm4v',
};

/**
 * Where in the design centre a file was captured.
 *
 * Free text is not accepted for either: they become filters and folder names,
 * and a typo would quietly create a section nothing else can see.
 */
const KNOWN_STAGES = new Set(['capture', 'design', 'scope', 'price', 'documents']);
const KNOWN_TRADES = new Set([
  'deck', 'structures', 'hardscape', 'siding', 'openings',
  'kitchen', 'bathroom', 'flooring', 'roofing', 'general',
]);

function sectionTags(body: any): { stage: string; trade: string } {
  const stage = String(body?.stage || '').trim().toLowerCase();
  const trade = String(body?.trade || '').trim().toLowerCase();
  return {
    stage: KNOWN_STAGES.has(stage) ? stage : 'capture',
    trade: KNOWN_TRADES.has(trade) ? trade : 'general',
  };
}

/**
 * The owner key for this request, narrowed to what the caller may have.
 *
 * Returns null when they asked for somebody else's. Callers treat that as
 * "nothing here" rather than as an error: telling a stranger that a key exists
 * but is not theirs is still telling them it exists.
 */
function normalizeOwner(c: any): string | null {
  const asked = (c.req.query('owner') || '').trim();
  return permittedOwnerKey(c.get('designUser'), asked);
}

/** Strip the heavy `floors`/`elements` payload for list responses. */
function summarize(p: any) {
  const floorCount = Array.isArray(p.floors) ? p.floors.length : 0;
  const elementCount = Array.isArray(p.floors)
    ? p.floors.reduce((s: number, f: any) => s + (Array.isArray(f.elements) ? f.elements.length : 0), 0)
    : (Array.isArray(p.elements) ? p.elements.length : 0);
  return {
    id: p.id,
    name: p.name || 'Untitled Project',
    ownerKey: p.ownerKey,
    quoteId: p.quoteId || null,
    version: p.version || 1,
    floorCount,
    elementCount,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    /**
     * A slim slice of meta, so a list can be filtered and labelled.
     *
     * The full meta is deliberately not returned — for a floor plan it carries
     * the whole element tree and would make listing enormous. But stripping it
     * entirely broke every caller that filters by project kind or shows who a
     * project belongs to: the deck designer filtered on meta.kind and therefore
     * matched nothing, so its Open list was always empty. These few fields are
     * what a list needs and nothing more; opening a project still fetches the
     * whole record by id.
     */
    meta: p.meta
      ? {
        kind: p.meta.kind ?? null,
        customerId: p.meta.customerId ?? '',
        customerName: p.meta.customerName ?? '',
        jobId: p.meta.jobId ?? '',
        site: p.meta.site
          ? {
            projectName: p.meta.site.projectName ?? '',
            address: p.meta.site.address ?? '',
            town: p.meta.site.town ?? '',
            state: p.meta.site.state ?? '',
          }
          : null,
        /**
         * Enough to spot a walkthrough somebody abandoned halfway.
         *
         * The customer portal offers to pick one up where it was left, which it
         * can only do if listing tells it a half-finished one exists. Two
         * fields, in the spirit of the note above: what they said they wanted,
         * and whether they ever finished. Their written brief is deliberately
         * not here — it has no length limit and a list of twenty projects
         * should not carry twenty paragraphs. Resuming fetches the project by
         * id and gets it then.
         */
        intake: p.meta.intake
          ? {
            kindId: p.meta.intake.kindId ?? '',
            done: p.meta.intake.done === true,
          }
          : null,
      }
      : null,
  };
}

/**
 * Mark any quote made from an earlier version of this design as behind it.
 *
 * WHY HERE, AND WHY AT THIS MOMENT
 *
 * Staleness is computed once, by the thing that causes it, at the instant it
 * becomes true. The alternative is every screen that shows a quote loading the
 * design as well and comparing — which is the same question asked in four
 * places, answered four ways, and wrong wherever somebody forgot to ask.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It does not touch the money. A quote that is behind its design still says
 * exactly what it said when it was sent, because somebody may already have been
 * shown that figure. Re-pricing is a decision, not a consequence of nudging a
 * joist spacing — Eric's words: the quote will need adjusting after adjustments
 * if necessary. This only makes "if necessary" visible.
 */
async function markQuotesStale(designId: string, version: number): Promise<number> {
  if (!designId) return 0;
  try {
    const quotes: any[] = (await kv.getByPrefix('quote:')) || [];
    let marked = 0;
    for (const q of quotes) {
      if (!q || String(q.designId || '') !== String(designId)) continue;
      // A quote with no recorded version predates this being tracked, or was
      // made from a design that had never been saved. Leaving it alone is
      // right: claiming it is out of date would be a guess, and a false alarm
      // on a quote already in front of a customer is worse than saying nothing.
      //
      // Tested as a number rather than coerced, because `Number(null)` is 0 —
      // finite, smaller than every real version, and therefore a quote with no
      // version would be flagged stale by every save forever.
      const from = q.designVersion;
      if (typeof from !== 'number' || !Number.isFinite(from) || from >= version) continue;
      if (q.designStale === true) continue;
      const at = new Date().toISOString();
      await writeQuote(q.id, { ...q, designStale: true, designStaleAt: at });
      marked++;

      // The board keeps its own copy of the quote, and the board is what
      // somebody scans before ringing a customer. Flagging the quote record
      // alone would leave the warning in the one place nobody was looking.
      const jobId = String(q.workRequestId || '');
      if (!jobId) continue;
      try {
        const item: any = await kv.get(`pipeline_${jobId}`);
        if (item?.quote && String(item.quote.id || '') === String(q.id)) {
          await kv.set(`pipeline_${jobId}`, {
            ...item,
            quote: { ...item.quote, designStale: true, designStaleAt: at },
          });
        }
      } catch { /* the quote record still carries the flag */ }
    }
    return marked;
  } catch (error) {
    // A quote that fails to be flagged is a missing warning, not a broken save.
    console.log(`[DesignProjects] Could not flag quotes for ${designId}: ${error}`);
    return 0;
  }
}

/** Persist a snapshot and prune old ones beyond MAX_VERSIONS. */
async function snapshot(id: string, project: any, note: string) {
  const versionId = genId('V');
  const now = new Date().toISOString();
  const record = {
    versionId,
    projectId: id,
    version: project.version,
    note,
    createdAt: now,
    // Deep-ish copy so the snapshot is independent of the live record.
    data: JSON.parse(JSON.stringify({
      name: project.name,
      floors: project.floors ?? null,
      elements: project.elements ?? null,
      layers: project.layers ?? null,
      meta: project.meta ?? null,
    })),
  };
  await kv.set(VERSION_KEY(id, versionId), record);

  // Prune: keep newest MAX_VERSIONS.
  try {
    const versions: any[] = (await kv.getByPrefix(VERSION_PREFIX(id))) || [];
    if (versions.length > MAX_VERSIONS) {
      versions.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      const stale = versions.slice(MAX_VERSIONS);
      await Promise.all(stale.map(v => kv.del(VERSION_KEY(id, v.versionId))));
    }
  } catch (e) {
    console.log('[DesignProjects] Version prune skipped:', (e as any)?.message || e);
  }

  return versionId;
}

/**
 * Everything under /design-projects requires a signed-in person.
 *
 * Applied as router middleware rather than per route on purpose: a check that
 * has to be remembered on each new route is a check that will eventually be
 * forgotten, and this file had ten routes and none of them had one.
 *
 * Nothing is exempt, including /test. It reports only that the service is
 * running and nothing polls it, so an open route here would be one more thing
 * to reason about for no benefit.
 */
designProjectsRouter.use('/make-server-3eae23a6/design-projects/*', async (c, next) => {
  const user = await designActor(c);
  if (!user) return c.json({ success: false, error: 'Sign in to open designs.' }, 401);
  c.set('designUser', user);
  await next();
});
designProjectsRouter.use('/make-server-3eae23a6/design-projects', async (c, next) => {
  const user = await designActor(c);
  if (!user) return c.json({ success: false, error: 'Sign in to open designs.', projects: [] }, 401);
  c.set('designUser', user);
  await next();
});

// ─── routes ───────────────────────────────────────────────────────────────────

designProjectsRouter.get('/make-server-3eae23a6/design-projects/test', (c) =>
  c.json({ success: true, message: 'Design Projects service running', timestamp: new Date().toISOString() }),
);

/**
 * POST /design-projects — create OR upsert a project, capturing a version snapshot.
 * Body: { id?, name, ownerKey, floors?, elements?, layers?, quoteId?, note? }
 */
designProjectsRouter.post('/make-server-3eae23a6/design-projects', async (c) => {
  try {
    const body = await c.req.json();
    const ownerKey = permittedOwnerKey(c.get('designUser'), body.ownerKey || 'shared');
    if (!ownerKey) return c.json({ success: false, error: 'That is not yours to save to.' }, 403);
    const now = new Date().toISOString();
    const id = body.id || genId('DPRJ');

    const existing = await kv.get(PROJECT_KEY(ownerKey, id));
    const version = existing ? (Number(existing.version) || 1) + 1 : 1;

    const project = {
      id,
      ownerKey,
      name: body.name || existing?.name || 'Untitled Project',
      floors: body.floors ?? existing?.floors ?? null,
      elements: body.elements ?? existing?.elements ?? null,
      layers: body.layers ?? existing?.layers ?? null,
      quoteId: body.quoteId ?? existing?.quoteId ?? null,
      meta: body.meta ?? existing?.meta ?? null,
      version,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await kv.set(PROJECT_KEY(ownerKey, id), project);
    const versionId = await snapshot(id, project, body.note || (existing ? 'Auto-saved' : 'Created'));

    const staleQuotes = await markQuotesStale(id, version);

    console.log(`[DesignProjects] Saved ${id} (v${version}) for ${ownerKey}${staleQuotes ? ` — ${staleQuotes} quote(s) now behind the design` : ''}`);
    return c.json({ success: true, project, versionId, staleQuotes });
  } catch (error: any) {
    console.error('[DesignProjects] Save error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to save project' }, 500);
  }
});

/**
 * POST /design-projects/:id/photos — attach site photos to a saved project.
 *
 * Body: { ownerKey?, photos: [{ name, dataUri }] }
 *
 * Only accepts image types, only from a signed-in person, and only up to a
 * ceiling per project — an upload route that takes anything at any size from
 * anybody is a way to fill somebody else's storage bill.
 */
designProjectsRouter.post('/make-server-3eae23a6/design-projects/:id/photos', async (c) => {
  try {
    const user = await designActor(c);
    if (!user) return c.json({ success: false, error: 'Sign in to attach photos.' }, 401);

    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));

    /**
     * The owner is checked, not taken.
     *
     * This route used to read `ownerKey` straight from the body and write to
     * whatever it named. The read and delete routes beside it both narrow the
     * asked-for owner against the signed-in user; this one did not, so any
     * signed-in account that knew another owner's key could attach photographs
     * to their project. Same helper, same answer as its neighbours now.
     */
    const ownerKey = permittedOwnerKey(user, String(body?.ownerKey || 'shared'));
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);

    const project = await kv.get(PROJECT_KEY(ownerKey, id));
    if (!project) return c.json({ success: false, error: 'That project could not be found.' }, 404);

    const incoming = Array.isArray(body?.photos) ? body.photos.slice(0, MAX_PHOTOS_PER_PROJECT) : [];
    if (!incoming.length) return c.json({ success: false, error: 'No photos were sent.' }, 400);

    const sb = service();
    await ensurePhotoBucket(sb);

    const existing: any[] = (await kv.get(PHOTOS_KEY(ownerKey, id))) || [];
    const room = MAX_PHOTOS_PER_PROJECT - existing.length;
    if (room <= 0) {
      return c.json({ success: false, error: `This project already holds ${MAX_PHOTOS_PER_PROJECT} photos.` }, 409);
    }

    const added: any[] = [];
    const skipped: string[] = [];
    for (const item of incoming.slice(0, room)) {
      const name = String(item?.name || 'photo').slice(0, 200);
      const m = /^data:([a-z0-9.+/-]+);base64,(.+)$/i.exec(String(item?.dataUri || '').trim());
      if (!m) { skipped.push(`${name} — could not be read`); continue; }

      const contentType = m[1].toLowerCase();
      const ext = PHOTO_TYPES[contentType];
      if (!ext) { skipped.push(`${name} — ${contentType} is not an image`); continue; }

      let bytes: Uint8Array;
      try {
        const bin = atob(m[2]);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      } catch { skipped.push(`${name} — could not be decoded`); continue; }

      if (bytes.byteLength > MAX_PHOTO_BYTES) {
        skipped.push(`${name} — larger than ${Math.round(MAX_PHOTO_BYTES / 1024 / 1024)}MB`);
        continue;
      }

      const photoId = crypto.randomUUID();
      const path = `${ownerKey}/${id}/${photoId}.${ext}`;
      const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType, upsert: true });
      if (error) { skipped.push(`${name} — ${error.message}`); continue; }

      added.push({
        photoId, name, path, contentType,
        bytes: bytes.byteLength,
        kind: 'photo',
        // Which part of the design centre this was taken in. Without it every
        // picture on a job lands in one heap and cannot be shown back beside
        // the work it is about — the kitchen photographs on the kitchen, the
        // elevation walk on siding.
        ...sectionTags(body),
        addedAt: new Date().toISOString(),
        addedBy: String(user.email || '').toLowerCase(),
      });
    }

    if (added.length) await kv.set(PHOTOS_KEY(ownerKey, id), [...existing, ...added]);

    console.log(`[DesignProjects] ${added.length} photo(s) attached to ${id}${skipped.length ? `, ${skipped.length} skipped` : ''}`);
    return c.json({ success: true, added: added.length, skipped, total: existing.length + added.length });
  } catch (error: any) {
    console.error('[DesignProjects] Photo upload error:', error);
    return c.json({ success: false, error: error?.message || 'Could not attach those photos.' }, 500);
  }
});

/**
 * POST /design-projects/:id/video-url — a signed slot to upload one video into.
 *
 * Hands back a URL the browser can PUT the file straight to, so two hundred
 * megabytes never passes through this function. Nothing is recorded against the
 * project here: an upload that is started and abandoned should leave no trace,
 * and the confirm step below is what makes a video real.
 */
designProjectsRouter.post('/make-server-3eae23a6/design-projects/:id/video-url', async (c) => {
  try {
    const user = await designActor(c);
    if (!user) return c.json({ success: false, error: 'Sign in to add video.' }, 401);

    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const ownerKey = permittedOwnerKey(user, String(body?.ownerKey || 'shared'));
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);

    const project = await kv.get(PROJECT_KEY(ownerKey, id));
    if (!project) return c.json({ success: false, error: 'That project could not be found.' }, 404);

    const contentType = String(body?.contentType || '').toLowerCase();
    const ext = VIDEO_TYPES[contentType];
    if (!ext) {
      return c.json({
        success: false,
        error: `${contentType || 'That file'} is not a video we can store. Send an MP4, a MOV or a WebM.`,
      }, 400);
    }

    // The claimed size, checked here so somebody is told before they spend ten
    // minutes uploading. It is checked again on confirm against what actually
    // landed, because this number comes from the browser.
    const claimed = Number(body?.bytes) || 0;
    if (claimed > MAX_VIDEO_BYTES) {
      return c.json({
        success: false,
        error: `That video is ${Math.round(claimed / 1024 / 1024)}MB and the limit is `
          + `${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)}MB. A shorter clip of the part that matters works better anyway.`,
      }, 400);
    }

    const existing: any[] = (await kv.get(PHOTOS_KEY(ownerKey, id))) || [];
    const videos = existing.filter((r: any) => r?.kind === 'video').length;
    if (videos >= MAX_VIDEOS_PER_PROJECT) {
      return c.json({
        success: false,
        error: `This project already holds ${MAX_VIDEOS_PER_PROJECT} videos. Remove one to add another.`,
      }, 409);
    }

    const sb = service();
    await ensurePhotoBucket(sb);

    const mediaId = crypto.randomUUID();
    const path = `${ownerKey}/${id}/${mediaId}.${ext}`;
    const { data, error } = await sb.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path);
    if (error || !data?.signedUrl) {
      return c.json({ success: false, error: error?.message || 'Could not open an upload slot.' }, 500);
    }

    return c.json({ success: true, mediaId, path, uploadUrl: data.signedUrl, token: data.token });
  } catch (error: any) {
    console.error('[DesignProjects] Video URL error:', error);
    return c.json({ success: false, error: error?.message || 'Could not open an upload slot.' }, 500);
  }
});

/**
 * POST /design-projects/:id/video-confirm — record a video that finished uploading.
 *
 * Reads the object back out of storage rather than taking the client's word for
 * what landed. A video that is not there, or is over the ceiling, is removed
 * and refused — otherwise the limit would be enforced against a number the
 * uploader chose.
 */
designProjectsRouter.post('/make-server-3eae23a6/design-projects/:id/video-confirm', async (c) => {
  try {
    const user = await designActor(c);
    if (!user) return c.json({ success: false, error: 'Sign in to add video.' }, 401);

    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const ownerKey = permittedOwnerKey(user, String(body?.ownerKey || 'shared'));
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);

    const mediaId = String(body?.mediaId || '').trim();
    const path = String(body?.path || '').trim();
    // The path must be inside this owner's folder for this project. It comes
    // back from the browser, and a path pointing somewhere else would file a
    // video against somebody else's design.
    if (!mediaId || !path.startsWith(`${ownerKey}/${id}/`)) {
      return c.json({ success: false, error: 'That upload does not belong to this design.' }, 400);
    }

    const sb = service();
    const folder = `${ownerKey}/${id}`;
    const { data: listed } = await sb.storage.from(PHOTO_BUCKET).list(folder, {
      search: path.slice(folder.length + 1),
    });
    const found = (listed || []).find((o: any) => `${folder}/${o.name}` === path);
    if (!found) {
      return c.json({ success: false, error: 'That video did not finish uploading. Try again.' }, 404);
    }

    const bytes = Number(found?.metadata?.size) || 0;
    if (bytes > MAX_VIDEO_BYTES) {
      // Over the ceiling, so it does not stay in storage costing money.
      await sb.storage.from(PHOTO_BUCKET).remove([path]).catch(() => {});
      return c.json({
        success: false,
        error: `That video is ${Math.round(bytes / 1024 / 1024)}MB and the limit is `
          + `${Math.round(MAX_VIDEO_BYTES / 1024 / 1024)}MB.`,
      }, 400);
    }

    const existing: any[] = (await kv.get(PHOTOS_KEY(ownerKey, id))) || [];
    if (existing.some((r: any) => r?.photoId === mediaId)) {
      return c.json({ success: true, alreadyRecorded: true, total: existing.length });
    }

    const record = {
      photoId: mediaId,
      name: String(body?.name || 'video').slice(0, 200),
      path,
      contentType: String(found?.metadata?.mimetype || body?.contentType || 'video/mp4').toLowerCase(),
      bytes,
      kind: 'video',
      ...sectionTags(body),
      addedAt: new Date().toISOString(),
      addedBy: String(user.email || '').toLowerCase(),
    };
    await kv.set(PHOTOS_KEY(ownerKey, id), [...existing, record]);

    console.log(`[DesignProjects] video ${mediaId} (${Math.round(bytes / 1024 / 1024)}MB) attached to ${id}`);
    return c.json({ success: true, total: existing.length + 1 });
  } catch (error: any) {
    console.error('[DesignProjects] Video confirm error:', error);
    return c.json({ success: false, error: error?.message || 'Could not record that video.' }, 500);
  }
});

/**
 * GET /design-projects/:id/photos?owner=... — the photos attached to a project.
 *
 * Signed URLs rather than public ones, so a link that leaks stops working
 * rather than standing open forever.
 */
designProjectsRouter.get('/make-server-3eae23a6/design-projects/:id/photos', async (c) => {
  try {
    const user = await designActor(c);
    if (!user) return c.json({ success: false, error: 'Sign in to view these photos.', photos: [] }, 401);

    const ownerKey = normalizeOwner(c);
    // Not theirs. Answered as absent rather than refused: telling somebody a
    // key exists but belongs to another is still telling them it exists.
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);
    const id = c.req.param('id');
    const records: any[] = (await kv.get(PHOTOS_KEY(ownerKey, id))) || [];
    if (!records.length) return c.json({ success: true, photos: [] });

    const sb = service();
    const photos = await Promise.all(records.map(async (r) => {
      let url: string | null = null;
      try {
        const { data } = await sb.storage.from(PHOTO_BUCKET).createSignedUrl(r.path, 60 * 60);
        url = data?.signedUrl || null;
      } catch { /* a photo that will not sign is reported without a link */ }
      return {
        photoId: r.photoId, name: r.name, contentType: r.contentType, addedAt: r.addedAt, url,
        // Records written before capture was tagged carry neither field. They
        // are reported as the Capture stage and no particular trade, which is
        // where they were in fact taken — that was the only stage that took a
        // file at the time.
        kind: r.kind || 'photo',
        stage: r.stage || 'capture',
        trade: r.trade || 'general',
        bytes: r.bytes || 0,
      };
    }));

    return c.json({ success: true, photos });
  } catch (error: any) {
    console.error('[DesignProjects] Photo list error:', error);
    return c.json({ success: false, error: error?.message || 'Could not read those photos.', photos: [] }, 500);
  }
});

/** DELETE /design-projects/:id/photos/:photoId — detach one photo. */
designProjectsRouter.delete('/make-server-3eae23a6/design-projects/:id/photos/:photoId', async (c) => {
  try {
    const user = await designActor(c);
    if (!user) return c.json({ success: false, error: 'Sign in to remove photos.' }, 401);

    const ownerKey = normalizeOwner(c);
    // Not theirs. Answered as absent rather than refused: telling somebody a
    // key exists but belongs to another is still telling them it exists.
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);
    const id = c.req.param('id');
    const photoId = c.req.param('photoId');

    const records: any[] = (await kv.get(PHOTOS_KEY(ownerKey, id))) || [];
    const target = records.find((r) => r.photoId === photoId);
    if (!target) return c.json({ success: false, error: 'That photo is not on this project.' }, 404);

    try { await service().storage.from(PHOTO_BUCKET).remove([target.path]); } catch { /* record goes either way */ }
    await kv.set(PHOTOS_KEY(ownerKey, id), records.filter((r) => r.photoId !== photoId));

    return c.json({ success: true, removed: photoId });
  } catch (error: any) {
    return c.json({ success: false, error: error?.message || 'Could not remove that photo.' }, 500);
  }
});

/**
 * GET /design-projects?owner=... — list a user's projects (summaries only).
 */
designProjectsRouter.get('/make-server-3eae23a6/design-projects', async (c) => {
  try {
    const ownerKey = normalizeOwner(c);
    if (!ownerKey) return c.json({ success: true, count: 0, projects: [] });
    let projects: any[] = (await kv.getByPrefix(PROJECT_PREFIX(ownerKey))) || [];
    projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return c.json({ success: true, count: projects.length, projects: projects.map(summarize) });
  } catch (error: any) {
    console.error('[DesignProjects] List error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to list projects', projects: [] }, 500);
  }
});

/**
 * GET /design-projects/:id?owner=... — full project + its version history (metadata).
 */
designProjectsRouter.get('/make-server-3eae23a6/design-projects/:id', async (c) => {
  try {
    const ownerKey = normalizeOwner(c);
    // Not theirs. Answered as absent rather than refused: telling somebody a
    // key exists but belongs to another is still telling them it exists.
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);
    const id = c.req.param('id');
    const project = await kv.get(PROJECT_KEY(ownerKey, id));
    if (!project) return c.json({ success: false, error: 'Project not found' }, 404);

    const versions: any[] = (await kv.getByPrefix(VERSION_PREFIX(id))) || [];
    versions.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const history = versions.map(v => ({
      versionId: v.versionId,
      version: v.version,
      note: v.note,
      createdAt: v.createdAt,
    }));

    return c.json({ success: true, project, versions: history });
  } catch (error: any) {
    console.error('[DesignProjects] Get error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to get project' }, 500);
  }
});

/**
 * GET /design-projects/:id/versions/:versionId — fetch a specific snapshot's data.
 */
designProjectsRouter.get('/make-server-3eae23a6/design-projects/:id/versions/:versionId', async (c) => {
  try {
    const id = c.req.param('id');
    const versionId = c.req.param('versionId');
    const version = await kv.get(VERSION_KEY(id, versionId));
    if (!version) return c.json({ success: false, error: 'Version not found' }, 404);
    return c.json({ success: true, version });
  } catch (error: any) {
    console.error('[DesignProjects] Get version error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to get version' }, 500);
  }
});

/**
 * POST /design-projects/:id/restore — restore a version as the current project.
 * Body: { ownerKey, versionId }. Restoring itself creates a new version.
 */
designProjectsRouter.post('/make-server-3eae23a6/design-projects/:id/restore', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const ownerKey = (body.ownerKey || 'shared').trim();
    const versionId = body.versionId;

    const project = await kv.get(PROJECT_KEY(ownerKey, id));
    if (!project) return c.json({ success: false, error: 'Project not found' }, 404);
    const version = await kv.get(VERSION_KEY(id, versionId));
    if (!version) return c.json({ success: false, error: 'Version not found' }, 404);

    const now = new Date().toISOString();
    project.floors = version.data.floors ?? project.floors;
    project.elements = version.data.elements ?? project.elements;
    project.layers = version.data.layers ?? project.layers;
    project.name = version.data.name ?? project.name;
    project.version = (Number(project.version) || 1) + 1;
    project.updatedAt = now;

    await kv.set(PROJECT_KEY(ownerKey, id), project);
    const newVersionId = await snapshot(id, project, `Restored from v${version.version}`);

    return c.json({ success: true, project, versionId: newVersionId });
  } catch (error: any) {
    console.error('[DesignProjects] Restore error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to restore version' }, 500);
  }
});

/**
 * DELETE /design-projects/:id?owner=... — remove a project and all its versions.
 */
designProjectsRouter.delete('/make-server-3eae23a6/design-projects/:id', async (c) => {
  try {
    const ownerKey = normalizeOwner(c);
    // Not theirs. Answered as absent rather than refused: telling somebody a
    // key exists but belongs to another is still telling them it exists.
    if (!ownerKey) return c.json({ success: false, error: 'That design could not be found.' }, 404);
    const id = c.req.param('id');
    await kv.del(PROJECT_KEY(ownerKey, id));
    const versions: any[] = (await kv.getByPrefix(VERSION_PREFIX(id))) || [];
    await Promise.all(versions.map(v => kv.del(VERSION_KEY(id, v.versionId))));
    return c.json({ success: true });
  } catch (error: any) {
    console.error('[DesignProjects] Delete error:', error);
    return c.json({ success: false, error: error?.message || 'Failed to delete project' }, 500);
  }
});

export default designProjectsRouter;
