/**
 * Phoenix Exchange — compiling the directory, one town at a time.
 *
 * The part that touches the world. Every rule it applies lives somewhere pure
 * and tested: `exchangeOsm.ts` turns an Overpass element into a record and
 * decides whether it belongs to the territory, `exchangeIngest.ts` decides
 * what a listing may contain, how two records are the same business, and what
 * a re-import is allowed to change. This file fetches, writes, and counts.
 *
 * IT RUNS ONE TOWN PER CALL, AND THAT IS THE DESIGN
 *
 * The public Overpass endpoint answered 504 on two of three towns during
 * testing, repeatedly. It is a free shared service and it is entitled to say
 * no. So a run is a town, the caller decides when to come back, and a failure
 * costs one town rather than the whole directory. `mergeListing` makes
 * re-running safe, which is what makes "try again later" a real answer rather
 * than a hope.
 *
 * DRY RUN IS THE DEFAULT
 *
 * The route writes nothing unless it is asked to in so many words. Compiling a
 * directory inserts hundreds of rows describing real businesses that never
 * asked to be there; being able to see exactly what a run would do, before it
 * does it, is worth the one extra parameter.
 *
 * WHAT IT WILL NOT DO
 *
 * It never touches a claimed listing — `mergeListing` returns an empty patch
 * for one, and this file does not second-guess it. It never overwrites an
 * answer on an unclaimed listing either; it only fills gaps. And it never
 * invents a category: an unrecognised trade is left unassigned, which is
 * visible and fixable, rather than guessed into something adjacent.
 *
 * ATTRIBUTION IS A LICENCE TERM. OSM data is ODbL, and every listing written
 * here records `openstreetmap` as its source so the obligation can be met and
 * audited rather than remembered.
 */
import { createClient } from "npm:@supabase/supabase-js@2.39.7";
/* Where a half-fetched town waits between ticks. See `partialKey`. */
import * as kv from "./kv_store.tsx";
import {
  osmToRegistryRecord,
  osmCoordinates,
  overpassClassQueries,
  truncatedClasses,
  dedupeOsmElements,
  belongsToTerritory,
  OSM_ATTRIBUTION,
  type OverpassElement,
} from "./exchangeOsm.ts";
import {
  toListing,
  dedupeListings,
  mergeListing,
  listingSlug,
  collidesWithInviteSlug,
  type ListingCandidate,
} from "./exchangeIngest.ts";

/**
 * Not Overpass itself — the one locked path on our own Worker that forwards to
 * it and adds the `User-Agent` this runtime will not send. The full reasoning
 * is on `askOverpass` below and in `cloudflare/origin-proxy.js`.
 *
 * Overpass's real address lives in the Worker and nowhere else, so no change
 * here can redirect this traffic anywhere.
 */
const OVERPASS_VIA = "https://api.theblackphoenixcompany.com/__osm/interpreter";

/**
 * Overpass itself, used ONLY when the hop above fails in the one way that is
 * about the hop rather than about Overpass.
 *
 * MEASURED 2026-12-06, after eleven weeks in which Hudson and Windham never
 * compiled and every tick recorded "Overpass refused 521/522":
 *
 *   overpass-api.de, asked directly        200, 573 shops for Hudson, 46s
 *   the same query again                   200, 34s / 52s / 63s / 70s
 *   overpass-api.de response headers       `Server: nginx`, no `cf-ray`
 *   the proxy hop, every tick              521 after ~0.5s, or 522 after ~39s
 *
 * Overpass IS NOT BEHIND CLOUDFLARE, so it cannot be the thing emitting 521 or
 * 522 — and the Worker catches its own subrequest failures and answers 502
 * ("Overpass could not be reached through the proxy"), so those codes are not
 * the Worker either. They are Cloudflare's, for our own hostname, when the
 * Worker does not finish. A query that takes 34 to 70 seconds cannot be held
 * open through that hop; one that takes two can.
 *
 * So the recorded conclusion — "nothing is wrong with us, Overpass is at
 * capacity" — was true on 2026-11-14 and is not what has been happening since.
 * It reads identically from the outside, which is why it stood for weeks.
 *
 * WHY THE HOP IS STILL TRIED FIRST. It exists to add a User-Agent that this
 * runtime was believed unable to send, and if that is still true a direct call
 * earns a 406 and nothing else. Trying the proxy first keeps the working path
 * working; the fallback only runs when the proxy has already failed in the
 * Cloudflare way, where the alternative today is giving the town up for an
 * hour. The ledger records which route answered, so this settles the open
 * question in `found-not-fixed.md` with evidence instead of argument.
 */
const OVERPASS_DIRECT = "https://overpass-api.de/api/interpreter";

/**
 * One agent for the whole project, byte-identical to the Worker's.
 *
 * `cloudflare/origin-proxy.js` says why: Overpass rates and blocks by client,
 * and two agents from one project is two things to be blocked for.
 */
const OVERPASS_AGENT =
  "PhoenixExchange/1.0 (local business directory; contact blackphoenixbuilds@proton.me)";

/**
 * The statuses that mean "the hop broke", not "Overpass has an opinion".
 *
 * 520-524 are Cloudflare's own range and Overpass is not behind Cloudflare, so
 * seeing one of these on the proxy path is positive evidence about the hop. A
 * 429 or a 406 is NOT here on purpose: those are Overpass talking, and asking
 * it again by a different door would be rude at best and get us blocked at
 * worst.
 */
const HOP_BROKE = new Set([520, 521, 522, 523, 524]);

/**
 * Proof to the Worker that the caller is us.
 *
 * Throws rather than sending an empty header. Without it the Worker answers
 * 401 and the run records "Overpass refused 401", which reads as Overpass
 * having an opinion about our credentials — and that sentence would send
 * somebody to the wrong service entirely. The same secret the inbound proxy
 * uses; Supabase already holds it.
 */
function edgeOriginSecret(): string {
  const secret = String(Deno.env.get("EDGE_ORIGIN_SECRET") || "").trim();
  if (!secret) {
    throw new Error(
      "EDGE_ORIGIN_SECRET is not set on the server, so the Overpass proxy cannot be reached. "
      + "It is the same secret the Cloudflare origin lock uses.",
    );
  }
  return secret;
}

/** Overpass is slow by nature; this is the ceiling before we give the town up. */
const OVERPASS_TIMEOUT_MS = 90_000;

/**
 * How long one TICK may spend asking Overpass, before it saves what it has and
 * leaves the rest to the next tick.
 *
 * WHY A TOWN IS NO LONGER COMPILED IN ONE GO. Measured 2026-12-06: the same
 * Hudson queries answered in 34, 46, 52, 63 and 70 seconds. Four of those in
 * series is three to five minutes, which is longer than an edge function
 * lives — so compiling a town atomically required four consecutive fast
 * answers from a free endpoint that rarely gives one. Hudson and Windham never
 * compiled once in eleven weeks.
 *
 * 90 seconds fits comfortably inside the runtime and leaves room for the
 * listing writes on the tick that finishes. On a fast day it swallows two
 * classes; on a slow one it gets one and that is still progress, which is the
 * difference between this and what came before.
 *
 * A tick that runs out of budget is a SUCCESS, not a failure: it did its work
 * and said how far it got. Only an error is an error.
 */
const OVERPASS_PHASE_BUDGET_MS = 90_000;

/**
 * Where a half-fetched town waits for the next tick.
 *
 * Raw OSM elements, by class, because the dedupe and the listing write have to
 * see all four classes at once — a bakery that bakes on site answers both
 * `shop` and `craft`, and identity is OSM's own type and id. Writing listings
 * class by class would mean four partial passes over the same town and a
 * second chance to create a duplicate of something we already hold.
 *
 * So the elements accumulate and NOTHING is written until the set is whole.
 * Hudson's `shop` class is about 240KB of JSON; four classes is well within
 * what a JSONB value holds.
 */
const partialKey = (slug: string) => `exchange:ingest:partial:${slug}`;

/**
 * How long a half-finished town may sit before it is started again.
 *
 * Six hours. Long enough for four hourly ticks to finish a town even if each
 * only manages one class, short enough that a town abandoned mid-way — the
 * radius changed, the run crashed, somebody compiled it by hand — is not
 * stitched together from this morning's data and tonight's.
 */
const PARTIAL_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

interface PartialTown {
  radiusMetres: number;
  startedAt: string;
  /** Class name to the raw elements it returned. */
  classes: Record<string, OverpassElement[]>;
}

/** Null when there is nothing usable to resume — a fresh start is the answer. */
async function readPartial(slug: string, radiusMetres: number): Promise<PartialTown | null> {
  try {
    const held = (await kv.get(partialKey(slug))) as PartialTown | null;
    if (!held || typeof held !== "object" || !held.classes) return null;

    /* A different radius is a different question, and mixing the answers would
       produce a town compiled from two different areas. */
    if (Number(held.radiusMetres) !== Number(radiusMetres)) return null;

    const age = Date.now() - Date.parse(String(held.startedAt || ""));
    if (!Number.isFinite(age) || age > PARTIAL_STALE_AFTER_MS) return null;

    return held;
  } catch {
    /* Unreadable progress is the same as none: start again rather than fail
       the tick over bookkeeping. */
    return null;
  }
}


/** The same size ceiling `safeFetch` applied, kept now that it is gone. */
const OVERPASS_MAX_BYTES = 8_000_000;

export interface IngestOutcome {
  territory: string;
  /**
   * Whether this run finished the town, or only moved it along.
   *
   * FALSE MEANS NOTHING WAS WRITTEN AND NOTHING MAY BE STAMPED. A town is
   * four Overpass classes and they no longer have to arrive in one tick — see
   * `OVERPASS_PHASE_BUDGET_MS`. An incomplete run is a success that got part
   * of the way; the caller must leave `last_compiled_at` alone so the same
   * town is picked again next tick and carries on.
   */
  complete: boolean;
  /** Which classes are in hand and which are still owed, when incomplete. */
  progress?: { fetched: string[]; remaining: string[] };
  /**
   * Whether residents can see this town yet.
   *
   * Reported because compiling now works on a hidden town — see the note on
   * the territory lookup — and a run that created 400 listings nobody can see
   * must say so. Otherwise "Compiled hudson-nh: 412 new" reads as done, and
   * the town stays invisible with nothing to suggest a step is outstanding.
   */
  status?: string;
  found: number;
  outsideTerritory: number;
  notListable: number;
  duplicates: number;
  created: number;
  filled: number;
  untouched: number;
  uncategorised: number;
  /**
   * Listings already in the directory that gained a category this run,
   * because one now exists that did not when they were compiled.
   */
  categorised: number;
  /**
   * Feature classes that came back at their query's limit, and so may have
   * been cut short. Empty is the normal and expected answer; anything in here
   * means the town should be re-run over a smaller radius, because the
   * directory it produced is short by an unknown amount.
   */
  truncated: string[];
  attribution: string;
  dryRun: boolean;
  error?: string;
}

/**
 * The category a business may actually hold, for a slug that might name a
 * service under one.
 *
 * A BUSINESS HOLDS A CATEGORY, NEVER A SERVICE UNDER ONE. The alias table can
 * resolve a phrase to a service leaf: "lawyer" resolves to `family-law`,
 * whose parent is `lawyers`. Inserting the leaf is refused by
 * `exchange_org_category_guard` with "a business holds categories, not
 * individual services" — and because that insert was the last thing done for a
 * listing, the organisation row went in and its category did not.
 *
 * Found compiling Manchester, which has eleven law offices: every one resolved
 * to the service. Taking the parent is the same rule the read path already
 * applies in reverse, since a category page lists the businesses holding its
 * parent (`holdingId` in exchangeDirectory). One copy, used by both the
 * create and the fill paths.
 */
async function holdingCategoryId(sb: any, slug: string): Promise<string | null> {
  const { data } = await sb
    .from("exchange_category")
    .select("id, parent_id")
    .eq("slug", slug)
    .maybeSingle();
  return (data?.parent_id ?? data?.id) ?? null;
}

/**
 * Give an existing listing the category it could not have had.
 *
 * WHY THIS EXISTS
 *
 * The runner filled missing COLUMNS on a listing it had seen before and never
 * touched its categories. That was invisible until the taxonomy grew: on
 * 2026-10-12 a Shops & Retail section was added, and 595 of 1,090 compiled
 * listings — every shop in the directory — were sitting uncategorised because
 * when they were compiled there was nowhere to put a shop. Re-running the
 * ingest would have found them all, filled nothing, and reported them
 * untouched.
 *
 * It adds only. A listing that already holds a category keeps it, because a
 * person may have corrected it by hand and a re-run must never overrule that.
 */
async function fillMissingCategory(
  sb: any,
  orgId: string,
  categorySlug: string | null,
  dryRun: boolean,
): Promise<boolean> {
  if (!categorySlug) return false;

  const { data: already } = await sb
    .from("organization_category")
    .select("org_id")
    .eq("org_id", orgId)
    .limit(1);
  if (already?.length) return false;

  const holdingId = await holdingCategoryId(sb, categorySlug);
  if (!holdingId) return false;
  if (dryRun) return true;

  const { error } = await sb
    .from("organization_category")
    .insert({ org_id: orgId, category_id: holdingId });
  // A guard refusal or a race must not end the town, and must not be counted
  // as a success either.
  if (error) {
    console.error(`[exchange] could not categorise ${orgId}:`, error.message);
    return false;
  }
  return true;
}

/** The alias table as the resolver `toListing` expects. */
async function aliasIndex(sb: any): Promise<Map<string, string>> {
  const { data, error } = await sb
    .from("exchange_category_alias")
    .select("phrase, exchange_category ( slug )");
  if (error) throw new Error(`exchange_category_alias: ${error.message}`);

  const index = new Map<string, string>();
  for (const row of data ?? []) {
    const slug = (row as any)?.exchange_category?.slug;
    // The same normalisation the SQL `exchange_normalise_phrase` applies, so a
    // phrase resolves identically here and in the database.
    const phrase = String((row as any)?.phrase ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    if (slug && phrase) index.set(phrase, slug);
  }
  return index;
}

/**
 * Ask Overpass one question — through our own Cloudflare Worker.
 *
 * WHY THERE IS A HOP HERE AT ALL, 2026-11-13/14
 *
 * Overpass refuses a request that carries no `User-Agent`: its nginx front
 * door answers 406, and that is what every nightly tick got between
 * 2026-10-06 and 2026-11-14 while Hudson was chosen correctly every time and
 * never compiled. Measured against the live endpoint: this project's agent
 * gets 200, no agent gets exactly that 406 page.
 *
 * The agent was being set and was not arriving. Three spellings were tried
 * from the deployed function — a header object, a `Headers` instance with a
 * lowercase key, and a GET with the query in the URL — and the run record
 * named all three refused. A Supabase edge function cannot set `User-Agent`;
 * it is dropped silently rather than refused loudly, and that is not ours to
 * change.
 *
 * A Cloudflare Worker can, so `cloudflare/origin-proxy.js` carries one locked
 * path that sets it and forwards to a destination hardcoded THERE. Nothing in
 * this file chooses where that request lands, which is what keeps it from
 * being an open relay wearing our domain.
 *
 * TWO MIRRORS WERE TRIED FIRST AND BOTH WERE WORSE. kumi rate-limits an
 * unidentified caller; `overpass.osm.ch` answers 200 with an EMPTY database,
 * which would have compiled Hudson to zero businesses and reported success.
 * Being anonymous to a free service is also the thing its terms ask us not to
 * do — the hop keeps us identified, which is the point.
 */
/** Which door the answer came through, for the record and for the message. */
type Route = "proxy" | "direct";

/**
 * One attempt, against one route. Returns the response rather than throwing on
 * a non-2xx, because deciding what a status MEANS is `askOverpass`'s job and
 * the fallback depends on it.
 */
async function overpassAttempt(query: string, route: Route): Promise<Response> {
  const form = new URLSearchParams({ data: query }).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
  try {
    return await fetch(route === "proxy" ? OVERPASS_VIA : OVERPASS_DIRECT, {
      method: "POST",
      headers: route === "proxy"
        ? {
          "Content-Type": "application/x-www-form-urlencoded",
          // The ONE header that matters on this hop, and the whole reason the
          // hop exists. The agent is set by the Worker, which is allowed to.
          "X-Edge-Auth": edgeOriginSecret(),
          Accept: "application/json",
        }
        : {
          "Content-Type": "application/x-www-form-urlencoded",
          /*
           * Set here because there is no Worker in this path to set it. If the
           * runtime drops or overrides it, Overpass answers 406 and the run
           * record says exactly that — which is the measurement the proxy was
           * built on, finally taken.
           */
          "User-Agent": OVERPASS_AGENT,
          Accept: "application/json",
        },
      body: form,
      redirect: "error",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function askOverpass(query: string): Promise<OverpassElement[]> {
  let res: Response;
  let route: Route = "proxy";
  try {
    res = await overpassAttempt(query, "proxy");
  } catch (e: any) {
    throw new Error(`Overpass refused: ${e?.message || "the request never completed"}`);
  }

  /*
   * THE FALLBACK, AND THE ONLY CASE IT COVERS.
   *
   * A Cloudflare-range status on the proxy path is evidence about the hop, not
   * about Overpass — see OVERPASS_DIRECT. Overpass answers these same queries
   * in 34 to 70 seconds when asked directly, so giving the town up for an hour
   * on one of these is losing data we can have.
   *
   * ONE retry, not a loop: if the direct door also fails, that is worth
   * recording rather than hammering a free endpoint over.
   */
  if (!res.ok && HOP_BROKE.has(res.status)) {
    try {
      const second = await overpassAttempt(query, "direct");
      if (second.ok) {
        console.log(
          `[exchange] the Overpass proxy answered ${res.status}; the direct call answered ${second.status}`,
        );
        res = second;
        route = "direct";
      } else {
        /* Keep the direct answer: its status is the more informative of the
           two, and a 406 here is the measurement the proxy exists for. */
        console.log(
          `[exchange] proxy ${res.status}, direct ${second.status} — neither door answered`,
        );
        res = second;
        route = "direct";
      }
    } catch {
      /* The direct attempt never completed. Fall through reporting the
         PROXY's status, which is what actually happened first. */
    }
  }

  const text = (await res.text().catch(() => "")).slice(0, OVERPASS_MAX_BYTES);
  const result = { ok: res.ok, status: res.status, body: text, error: undefined as string | undefined };

  if (!result.ok || !result.body) {
    /**
     * SAY WHAT OVERPASS ACTUALLY SAID.
     *
     * This threw `result.error || "Overpass did not answer"`, and `safeFetch`
     * sets `error` only when the request never completed — a blocked address, a
     * DNS failure, a timeout. A real HTTP response that is simply not 2xx comes
     * back as `{ ok: false, status }` with no `error` at all, so every refusal
     * BY Overpass was reported as Overpass not answering, with the status
     * thrown away.
     *
     * Found by firing the first real tick on 2026-10-16: the run recorded
     * "Overpass did not answer" after 906ms, which is far too fast to be a
     * timeout and was the clue. Asked directly, the endpoint was returning
     *
     *   502 — "This Overpass API server is currently at capacity. All query
     *   workers are busy and the request queue is full."
     *
     * which is a different situation with a different answer: nothing is wrong
     * with us, nothing is misconfigured, and the response is to come back
     * later. "Did not answer" reads as a network or credential problem and
     * sends somebody looking in the wrong place.
     *
     * 429 is the one that WOULD be about us — too many requests — and telling
     * the two apart matters, because one means wait and the other means we are
     * asking too often.
     */
    const status = result.status ? ` ${result.status}` : "";
    const detail = result.error
      ? result.error
      : result.status === 429
        ? "it is rate-limiting us, so we are asking too often"
        /*
         * 522 and 524 join 502 and 504 because they mean the same thing to us
         * and have the same answer: come back later.
         *
         * 502 is Overpass saying so in words — "all query workers are busy and
         * the request queue is full", which is what it returned on 2026-11-14
         * while this path was being proved. 522 and 524 are Cloudflare saying
         * it on Overpass's behalf when its origin stops answering at all; we
         * saw one after 39.7s on the first tick that got through the Worker.
         *
         * Lumping them in matters because 522 was landing in the "no usable
         * body" bucket, which reads like a bug in us. It is a busy endpoint,
         * and the clock already does the only correct thing: try again later.
         */
        : result.status === 502 || result.status === 504
          || result.status === 522 || result.status === 524
          ? "it is at capacity; all its query workers are busy"
          : result.status === 406
            // The refusal this whole hop exists to prevent. Seeing it again
            // means the Worker is not adding the agent — so the thing to look
            // at is cloudflare/origin-proxy.js, not Overpass and not this file.
            ? "it refused the request as unidentified, so the Worker is not adding our "
              + "User-Agent — check that cloudflare/origin-proxy.js is deployed"
            : result.status === 401 || result.status === 405 || result.status === 503
              // Our own Worker answering, not Overpass. Saying so stops the
              // next person debugging a free service that never saw us.
              ? "our Overpass proxy refused the request before it reached Overpass; "
                + "this is the Worker, not the endpoint"
              : "it answered with no usable body";

    /*
     * QUOTE THE ENDPOINT. A week of "it answered with no usable body" hid a
     * four-line nginx page that named the problem outright. Whatever it says
     * next, the run record should carry it.
     */
    const said = result.body
      ? ` It said: ${result.body.replace(/\s+/g, " ").trim().slice(0, 200)}`
      : "";
    /* Which door, because a failure through the proxy and a failure direct
       send somebody to different files. */
    const via = route === "direct" ? " (asked directly, the proxy having failed first)" : "";
    throw new Error(`Overpass refused${status}: ${detail}.${said}${via}`);
  }
  // A 504 comes back as an HTML page, not JSON. Saying so plainly beats a
  // JSON parse error that reads like our bug.
  if (!result.body.trimStart().startsWith("{")) {
    throw new Error("Overpass is busy right now (it answered with an error page). Try again shortly.");
  }

  const payload = JSON.parse(result.body);
  return Array.isArray(payload?.elements) ? payload.elements : [];
}

/**
 * Ask Overpass for one town, one feature class at a time.
 *
 * WHY NOT ONE QUERY. `out ... 800` caps the COMBINED result, so a single query
 * makes the four classes compete for one allowance and drops the overflow
 * silently — no flag, no warning, HTTP 200, well-formed JSON. Manchester lost
 * 431 of its 1231 features that way and produced a directory a third short
 * that looked completely normal, because every listing in it was real. See
 * `overpassClassQueries`.
 *
 * A class that comes back AT its limit is reported through `truncated`, which
 * `ingestTerritory` passes up into the outcome. That is the only signal
 * truncation gives, and a run that hides it is the bug all over again.
 */
async function fetchTown(
  slug: string,
  lat: number,
  lng: number,
  radiusMetres: number,
): Promise<{
  elements: OverpassElement[];
  truncated: string[];
  /** False when classes remain; the caller must not write or stamp anything. */
  complete: boolean;
  fetched: string[];
  remaining: string[];
}> {
  const startedAt = Date.now();
  const queries = overpassClassQueries(lat, lng, radiusMetres);

  /* What an earlier tick already got, if anything still usable. */
  const held = await readPartial(slug, radiusMetres);
  const classes: Record<string, OverpassElement[]> = { ...(held?.classes ?? {}) };
  const fetchedBefore = Object.keys(classes);

  // Sequentially, not in parallel: this is a shared free endpoint and four
  // simultaneous queries from one caller is not the courtesy its terms ask
  // for.
  for (const { className, query } of queries) {
    if (classes[className]) continue;

    /*
     * Checked BEFORE starting a class, not after. Beginning a 90-second query
     * with ten seconds of budget left is how a run gets killed by the runtime
     * instead of reporting, and a killed run leaves a `running` row and no
     * explanation at all.
     *
     * Stopping here is not a failure. What has been fetched is saved below and
     * the next tick carries on from it.
     */
    if (Date.now() - startedAt > OVERPASS_PHASE_BUDGET_MS) break;

    classes[className] = await askOverpass(query);
  }

  const fetched = queries.map((q) => q.className).filter((c) => classes[c]);
  const remaining = queries.map((q) => q.className).filter((c) => !classes[c]);

  if (remaining.length) {
    /*
     * Saved, so the next tick starts where this one stopped. `startedAt` is
     * the moment the FIRST class of this town was fetched, not now — otherwise
     * a town that gains one class per tick would never look stale and could
     * stitch together data from days apart.
     */
    await kv.set(partialKey(slug), {
      radiusMetres,
      startedAt: held?.startedAt ?? new Date().toISOString(),
      classes,
    } satisfies PartialTown);

    return {
      elements: [],
      truncated: [],
      complete: false,
      fetched,
      remaining,
    };
  }

  /* Whole. Clear the scratch space before anything can fail downstream and
     leave it behind to be resumed into a town that is already compiled. */
  await kv.del(partialKey(slug)).catch(() => {});

  const counts: Record<string, number> = {};
  const collected: OverpassElement[] = [];
  for (const { className } of queries) {
    const got = classes[className] ?? [];
    counts[className] = got.length;
    collected.push(...got);
  }

  // A feature can answer two classes — a bakery that bakes on site is both
  // `shop` and `craft` — so identity is OSM's own type and id.
  return {
    elements: dedupeOsmElements(collected),
    truncated: truncatedClasses(counts),
    complete: true,
    fetched,
    remaining: [],
  };
}

/**
 * Find the listing this candidate already is, if we have it.
 *
 * A SHARED PHONE MEANS THE SAME BUSINESS. A SHARED NAME DOES NOT.
 *
 * This matched on name alone, and the first real run showed what that costs:
 * Pelham now holds a Dunkin', a Subway, a McDonald's and a Supercuts, and
 * Salem has its own of each. Name-only matching would have found Pelham's and
 * skipped Salem's — quietly refusing to list a real business because a
 * different branch of the same chain was already in the directory.
 *
 * `dedupeKeyFor` already says the key is phone, or name PLUS postcode. The
 * postcode is the part that was missing here, and `organizations` does not
 * store one — so the territory stands in for it. Two businesses of the same
 * name in the same town are the same business; in different towns they are
 * not.
 */
async function findExisting(sb: any, candidate: ListingCandidate, territorySlug: string) {
  const COLUMNS = "id, name, phone, website, license_number, claim_state, listing_source";

  // Phone first, exactly as `dedupeKeyFor` reasons: two sources rarely agree
  // on an address and almost always agree on a number.
  if (candidate.phone) {
    const { data } = await sb
      .from("organizations")
      .select(COLUMNS)
      .eq("phone", candidate.phone)
      .limit(1)
      .maybeSingle();
    if (data) return data;
  }

  // Same name AND already in this territory.
  const { data: sameName } = await sb
    .from("organizations")
    .select(`${COLUMNS}, organization_territory!inner(territory_slug)`)
    .eq("name", candidate.name)
    .eq("organization_territory.territory_slug", territorySlug)
    .limit(1)
    .maybeSingle();

  return sameName ?? null;
}

/** A slug nothing else is using. */
async function freeSlug(sb: any, candidate: ListingCandidate): Promise<string> {
  const first = listingSlug(candidate.name);
  const withPostcode = listingSlug(candidate.name, candidate.postcode);

  for (const slug of [first, withPostcode]) {
    // A compiled listing must never take a slug the invite flow would build,
    // because ensureOrganization REUSES an org it finds by slug — see
    // collidesWithInviteSlug for what that would hand to the wrong person.
    if (collidesWithInviteSlug(slug)) continue;
    const { data } = await sb.from("organizations").select("id").eq("slug", slug).maybeSingle();
    if (!data) return slug;
  }

  // Two of the same name in the same postcode. Rare, and a numbered tail is
  // better than refusing to list the second one.
  for (let n = 2; n < 50; n += 1) {
    const slug = listingSlug(candidate.name, `${candidate.postcode ?? ""}${n}`);
    if (collidesWithInviteSlug(slug)) continue;
    const { data } = await sb.from("organizations").select("id").eq("slug", slug).maybeSingle();
    if (!data) return slug;
  }
  throw new Error(`could not find a free slug for ${candidate.name}`);
}

/**
 * Compile one territory.
 *
 * `dryRun` defaults to true at the route; this function does exactly what it
 * is told.
 */
export async function ingestTerritory(
  sb: any,
  territorySlug: string,
  options: { dryRun: boolean; radiusMetres?: number },
): Promise<IngestOutcome> {
  const outcome: IngestOutcome = {
    territory: territorySlug,
    complete: false,
    found: 0, outsideTerritory: 0, notListable: 0, duplicates: 0,
    created: 0, filled: 0, untouched: 0, uncategorised: 0, categorised: 0,
    truncated: [],
    attribution: OSM_ATTRIBUTION,
    dryRun: options.dryRun,
  };

  /**
   * ANY status, and that is the fix for a flow that could not complete.
   *
   * This filtered on `status = 'active'`, which made the documented way of
   * opening a town impossible. `ExchangeTowns.tsx` states the order of the
   * work — *"open it → create it HIDDEN — residents see nothing yet"*, then
   * *"compile it"*, then *"show it"* — and says after creating one: "X is open
   * and hidden. Compile it, then show it when it is worth visiting."
   *
   * Compiling it threw `no such territory`, every time, because the town it
   * had just told you to compile was hidden. So step three of a four-step flow
   * could never run, and the only way to compile a town was to promote it
   * first — publishing an empty town to residents, which is the precise thing
   * hiding it exists to prevent.
   *
   * Found on 2026-10-16 while answering why Hudson and Windham held no
   * listings. Both were created, both hidden, both with zero businesses, and
   * nothing anywhere said why.
   *
   * The filter was copied from the read path, where it is right: a resident is
   * served active towns only. Compiling is a staff act on a town that is
   * deliberately not yet visible, so the statuses it accepts are both of them.
   * `status` is constrained to `active` or `hidden` by the table, so there is
   * no third thing this now lets in.
   */
  const { data: territory, error: territoryError } = await sb
    .from("exchange_territory")
    .select("slug, name, state, postcodes, center_lat, center_lng, status")
    .eq("slug", territorySlug)
    .maybeSingle();

  if (territoryError) throw new Error(`exchange_territory: ${territoryError.message}`);
  if (!territory) throw new Error(`no such territory: ${territorySlug}`);
  if (territory.center_lat == null || territory.center_lng == null) {
    throw new Error(`${territorySlug} has no centre, so there is nowhere to search`);
  }
  outcome.status = String(territory.status || '');

  const { elements, truncated, complete, fetched, remaining } = await fetchTown(
    territorySlug,
    Number(territory.center_lat),
    Number(territory.center_lng),
    options.radiusMetres ?? 6000,
  );

  /*
   * PART OF THE WAY IS NOT FAILURE, AND IT IS NOT DONE EITHER.
   *
   * Returned before a single listing is touched. Writing a town from two of
   * its four classes would produce a directory missing every office and every
   * amenity, looking complete because every listing in it is real — the same
   * shape of fault as the truncation that cost Manchester 431 features.
   */
  if (!complete) {
    outcome.complete = false;
    outcome.progress = { fetched, remaining };
    return outcome;
  }

  const aliases = await aliasIndex(sb);
  outcome.complete = true;
  outcome.found = elements.length;
  outcome.truncated = truncated;

  const town = { name: territory.name, state: territory.state, territorySlug: territory.slug };
  const candidates: ListingCandidate[] = [];
  const coordinates = new Map<string, { lat: number; lng: number }>();

  for (const element of elements) {
    const record = osmToRegistryRecord(element, town);
    if (!record) continue;

    if (!belongsToTerritory(record, { postcodes: territory.postcodes, state: territory.state })) {
      outcome.outsideTerritory += 1;
      continue;
    }

    const candidate = toListing(record, aliases);
    if (!candidate) {
      outcome.notListable += 1;
      continue;
    }

    const point = osmCoordinates(element);
    if (point) coordinates.set(candidate.dedupeKey, point);
    candidates.push(candidate);
  }

  const deduped = dedupeListings(candidates);
  outcome.duplicates = candidates.length - deduped.length;
  outcome.uncategorised = deduped.filter((c) => !c.categorySlug).length;

  for (const candidate of deduped) {
    const existing = await findExisting(sb, candidate, territory.slug);
    const patch = mergeListing(existing, candidate);

    if (existing) {
      /**
       * Before anything else, because a listing with nothing else to fill
       * returns early below — and a missing category is the most likely thing
       * to be missing on a listing compiled before its category existed.
       */
      if (await fillMissingCategory(sb, existing.id, candidate.categorySlug, options.dryRun)) {
        outcome.categorised += 1;
      }
    }

    if (existing && Object.keys(patch).length === 0) {
      // Claimed, or owned by a human, or nothing to add. All three mean leave
      // it exactly as it is.
      outcome.untouched += 1;
      continue;
    }

    if (existing) {
      outcome.filled += 1;
      if (!options.dryRun) {
        await sb.from("organizations").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", existing.id);
      }
      continue;
    }

    outcome.created += 1;
    if (options.dryRun) continue;

    const point = coordinates.get(candidate.dedupeKey);
    const slug = await freeSlug(sb, candidate);

    const { data: created, error } = await sb
      .from("organizations")
      .insert({
        // Its own type, so a compiled pizzeria is never in front of a
        // construction screen that lists subcontractors.
        type: "exchange_business",
        name: candidate.name,
        slug,
        phone: candidate.phone,
        website: candidate.website,
        status: "active",
        claim_state: "listed",
        listing_source: "registry",
        verification_state: "unverified",
        service_lat: point?.lat ?? null,
        service_lng: point?.lng ?? null,
      })
      .select("id")
      .single();

    if (error) {
      // One bad row must not end the town.
      console.error(`[exchange] could not create ${candidate.name}:`, error.message);
      outcome.created -= 1;
      continue;
    }

    if (candidate.categorySlug && created?.id) {
      const holdingId = await holdingCategoryId(sb, candidate.categorySlug);
      if (holdingId) {
        await sb.from("organization_category")
          .insert({ org_id: created.id, category_id: holdingId });
      }
    }

    if (created?.id) {
      await sb.from("organization_territory")
        .insert({ org_id: created.id, territory_slug: territory.slug });
    }
  }

  return outcome;
}
