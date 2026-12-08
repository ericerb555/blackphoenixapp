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
  /**
   * Class name to a pg_net request id that is still in flight.
   *
   * THE WHOLE POINT OF THE ASYNC PATH. A tick fires what it needs and returns
   * immediately; a later tick collects. Nothing is held open, so there is no
   * connection for Cloudflare to drop and the 34-to-70 seconds Overpass takes
   * stops mattering.
   */
  pending?: Record<string, number>;
}

/**
 * Ask Overpass for one class, through Postgres.
 *
 * WHY NOT A fetch() FROM HERE. Measured 2026-12-07/08: this runtime cannot
 * send a User-Agent, so asked directly Overpass answers 406 Not Acceptable;
 * the Cloudflare Worker exists to add that header, and it cannot hold a
 * request open for the 34-70 seconds Overpass takes, which is where the 521
 * and 522 every tick recorded came from. Tiling the query smaller does not
 * help either — a quarter-size query still took 52.5s, because the wait is
 * Overpass's queue rather than the work.
 *
 * pg_net can set the agent and is asynchronous, which removes both problems at
 * once. `overpass_fetch` keeps the endpoint as a constant so no URL ever
 * travels from here — see the migration for why that matters.
 */
async function fireOverpass(sb: any, query: string, label: string): Promise<number | null> {
  const { data, error } = await sb.rpc("overpass_fetch", { p_query: query, p_label: label });
  if (error) {
    console.log(`[exchange] could not ask Overpass for ${label}: ${error.message}`);
    return null;
  }
  const id = Number(data);
  return Number.isFinite(id) ? id : null;
}

type Collected =
  | { state: "waiting" }
  | { state: "ok"; elements: OverpassElement[] }
  | { state: "failed"; why: string };

/** Read one reply, or say it has not arrived. Never throws. */
async function collectOverpass(sb: any, id: number, label: string): Promise<Collected> {
  try {
    const { data, error } = await sb.rpc("overpass_response", { p_id: id });
    if (error) return { state: "failed", why: error.message };

    const row = Array.isArray(data) ? data[0] : data;
    /* `answered: false` is pg_net saying "still in flight", which is NOT a
       failure — treating it as one would refire every tick and hammer a busy
       endpoint, which is the opposite of the backoff its 502 asks for. */
    if (!row || row.answered !== true) return { state: "waiting" };

    const status = Number(row.status_code);
    if (row.error_msg) return { state: "failed", why: String(row.error_msg) };
    if (status !== 200) {
      const said = String(row.content || "").replace(/\s+/g, " ").trim().slice(0, 160);
      return { state: "failed", why: `Overpass answered ${status}. ${said}` };
    }

    const body = String(row.content || "");
    if (!body.trimStart().startsWith("{")) {
      return { state: "failed", why: "Overpass answered with an error page rather than JSON" };
    }
    const payload = JSON.parse(body);
    const elements = Array.isArray(payload?.elements) ? payload.elements : [];
    console.log(`[exchange] ${label}: ${elements.length} element(s) collected from request ${id}`);
    return { state: "ok", elements };
  } catch (e: any) {
    return { state: "failed", why: String(e?.message ?? e) };
  }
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
/*
 * THE SYNCHRONOUS PATH WAS REMOVED HERE, 2026-12-08.
 *
 * `askOverpass` and its proxy attempt, retry schedule and phase budget are
 * gone because nothing calls them: `fetchTown` now fires through pg_net and
 * collects on a later tick. Keeping them would have left two ways to ask
 * Overpass, one of which could not work.
 *
 * The measurements that retired it are in the header of
 * 20261208210000_overpass_via_pg_net.sql and in tasks/found-not-fixed.md:
 * this runtime cannot send a User-Agent (406 asked directly), the Worker
 * that adds it cannot hold a 34-70 second request (hence the 521/522 every
 * tick recorded), and a quarter-size query still took 52.5s because the wait
 * is Overpass's queue rather than the work.
 *
 * `exchangeTerritoryRoutes.tsx` still has its own synchronous call through
 * the Worker, for the staff lookup and dry run. It has the same ceiling and
 * is noted in found-not-fixed rather than changed here.
 */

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
  sb: any,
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
  const queries = overpassClassQueries(lat, lng, radiusMetres);

  /* What earlier ticks already got, if anything still usable. */
  const held = await readPartial(slug, radiusMetres);
  const classes: Record<string, OverpassElement[]> = { ...(held?.classes ?? {}) };
  const pending: Record<string, number> = { ...(held?.pending ?? {}) };
  const problems: string[] = [];

  /*
   * COLLECT EVERYTHING, THEN FIRE AT MOST ONE.
   *
   * Nothing here waits. A class with a request in flight is read; if it has
   * landed the elements are kept, and if it has not the id stays for the next
   * tick. So a tick costs milliseconds whatever Overpass is doing.
   *
   * ONE REQUEST PER TICK, AND THAT IS THE COURTESY THE OLD CODE HAD.
   *
   * The synchronous version asked for the four classes in series with a note
   * saying why: "this is a shared free endpoint and four simultaneous queries
   * from one caller is not the courtesy its terms ask for." The first async
   * version lost that — it fired all four at once, and the 21:07 tick on
   * 2026-12-08 duly got four 502s back from an endpoint that was already at
   * capacity. Asking a busy service four things at once is both rude and
   * likelier to be refused.
   *
   * So: collect all, then fire ONE. Four hourly ticks fill a town, and a town
   * that has been missing since October is not in a hurry. The fetched count
   * goes up by one class an hour instead of risking the lot.
   */
  for (const { className } of queries) {
    if (classes[className]) continue;
    const inFlight = pending[className];
    if (typeof inFlight !== "number") continue;

    const got = await collectOverpass(sb, inFlight, `${slug}/${className}`);
    if (got.state === "ok") {
      classes[className] = got.elements;
      delete pending[className];
    } else if (got.state === "failed") {
      /* Drop the id so a later tick asks again. Overpass refusing for capacity
         is the common case, and the hourly clock is the backoff its own 502
         asks for. */
      problems.push(`${className}: ${got.why}`);
      delete pending[className];
    }
    /* `waiting` keeps the id untouched. */
  }

  const nextToAsk = queries.find(
    (q) => !classes[q.className] && typeof pending[q.className] !== "number",
  );
  if (nextToAsk) {
    const id = await fireOverpass(sb, nextToAsk.query, `${slug}/${nextToAsk.className}`);
    if (id !== null) pending[nextToAsk.className] = id;
  }

  const fetched = queries.map((q) => q.className).filter((c) => classes[c]);
  const remaining = queries.map((q) => q.className).filter((c) => !classes[c]);

  if (remaining.length) {
    await kv.set(partialKey(slug), {
      radiusMetres,
      startedAt: held?.startedAt ?? new Date().toISOString(),
      classes,
      pending,
    } satisfies PartialTown);

    if (problems.length) console.log(`[exchange] ${slug}: ${problems.join("; ")}`);

    return { elements: [], truncated: [], complete: false, fetched, remaining };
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
    sb,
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
