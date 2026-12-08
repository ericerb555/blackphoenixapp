/**
 * Why the Exchange stopped compiling, and the one thing in our control.
 *
 * Hudson and Windham have never compiled and every hourly tick for weeks
 * recorded "Overpass refused 521" or "522". The entry in found-not-fixed said
 * Overpass was at capacity and the hourly clock was the backoff it asks for.
 * That was true on 2026-11-14. It was not what had been happening since.
 *
 * MEASURED 2026-12-06, against the live endpoint:
 *
 *   overpass-api.de asked directly   200, 573 shops for Hudson, 46s
 *   the same query, four more times  34s / 52s / 63s / 70s, all 200
 *   its response headers             `Server: nginx`, NO `cf-ray`
 *   the proxy hop, every tick        521 after ~0.5s, or 522 after ~39s
 *
 * Overpass is not behind Cloudflare, so it cannot emit 521 or 522. And
 * `cloudflare/origin-proxy.js` catches its own subrequest failures and answers
 * 502 with "Overpass could not be reached through the proxy", so those codes
 * are not the Worker either. They are Cloudflare's own, for OUR hostname, when
 * the Worker does not finish — and a 34-to-70-second query cannot be held open
 * through that hop.
 *
 * This file asserts the shape of the response to that, because the shape is
 * what somebody will want to change later and the reasoning is easy to lose.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');

test('the ingest does not call Overpass itself at all', () => {
  /*
   * SETTLED BY MEASUREMENT, 2026-12-07 and 08, and this is the conclusion.
   *
   *   asked directly, this runtime earns 406 Not Acceptable — it cannot send
   *     a User-Agent, which is the entire reason the Worker hop exists
   *   the Worker can send it but cannot hold a request open for the 34-70
   *     seconds Overpass takes, which is where every 521/522 came from
   *   a QUARTER-SIZE query still took 52.5s, so tiling buys nothing: the wait
   *     is Overpass's queue, not the work
   *
   * Both synchronous doors are therefore shut, and the fetch moved to pg_net
   * through `overpass_fetch`, which can set the agent and does not wait.
   */
  assert.equal(src.includes('api.openai.com'), false);
  assert.equal(
    /fetch\(\s*OVERPASS_VIA/.test(src), false,
    'the synchronous proxy call should be gone, not merely unused',
  );
  /* The CODE, not the mention: the comment recording why it went names it,
     and a test that forbade the explanation would get the explanation deleted. */
  assert.equal(src.includes('function askOverpass'), false, 'the old function should be gone');
  assert.equal(src.includes('await askOverpass('), false, 'and nothing should call it');
  assert.match(src, /overpass_fetch/);
  assert.match(src, /overpass_response/);
});

test('a tick fires and returns; a later tick collects', () => {
  /* The property that makes this work at all: nothing is held open, so the
     34-70 seconds Overpass takes stops mattering and there is no connection
     for Cloudflare to drop. */
  const fn = src.slice(src.indexOf('async function fetchTown'));
  const body = fn.slice(0, fn.indexOf('const fetched ='));
  assert.match(body, /collectOverpass/, 'it must collect what is in flight');
  assert.match(body, /fireOverpass/, 'and fire what is missing');
  assert.ok(
    body.indexOf('collectOverpass') < body.indexOf('fireOverpass'),
    'collect BEFORE firing, or a class in flight would be asked twice',
  );
});

test('still in flight is NOT a failure', () => {
  /*
   * The distinction that keeps this polite. pg_net writes its response row
   * when the request completes, so an absent row means "not yet". Treated as
   * a failure it would refire every tick and hammer an endpoint that is
   * already refusing for load — the opposite of the backoff its 502 asks for.
   */
  assert.match(src, /state: "waiting"/);
  const collect = src.slice(src.indexOf('async function collectOverpass'));
  assert.match(collect.slice(0, 1400), /row\.answered !== true.*state: "waiting"/s);

  /*
   * And a waiting class KEEPS its request id while a failed one drops it, so
   * the next tick asks again. Asserted as the property rather than the
   * syntax: the first version of this test matched an `if (… "waiting")
   * continue;` and broke when the branch became an else-if, which says
   * nothing about whether the behaviour changed.
   */
  const loop = src.slice(src.indexOf('async function fetchTown'));
  const collectLoop = loop.slice(0, loop.indexOf('const nextToAsk'));
  const failedAt = collectLoop.indexOf('got.state === "failed"');
  const deleteAt = collectLoop.indexOf('delete pending[className];', failedAt);
  assert.ok(failedAt > 0, 'a failed collect must be handled explicitly');
  assert.ok(deleteAt > failedAt, 'the id is dropped only on failure, never while waiting');
});

test('the endpoint is a constant in SQL, so no URL travels from here', () => {
  /*
   * `overpass_fetch` is SECURITY DEFINER and reaches the network. Taking a URL
   * would let its caller make the database fetch anything inside Supabase's
   * network, metadata endpoints included. Only the query travels.
   */
  const mig = readFileSync(
    'supabase/migrations/20261208210000_overpass_via_pg_net.sql', 'utf8');
  assert.match(mig, /url := 'https:\/\/overpass-api\.de\/api\/interpreter'/);
  assert.match(mig, /SERVER-SIDE REQUEST FORGERY/);

  /* And the reader cannot stray into other integrations' replies. */
  assert.match(mig, /was not asked by overpass_fetch/);

  /* Server only. The hole found on 2026-12-07 was exactly this, forgotten. */
  for (const role of ['anon', 'authenticated']) {
    assert.ok(
      new RegExp(`revoke all on function public\.overpass_fetch[\s\S]{0,120}${role}`).test(mig)
      || mig.includes(`from public, anon, authenticated`),
      `${role} must not be able to call it`,
    );
  }
  assert.match(mig, /grant execute on function public\.overpass_fetch\(text, text\) to service_role/);
});



/* ── a town now compiles across ticks, and that has sharp edges ───────────── */

/**
 * WHY THIS CHANGED. Overpass answers each of Hudson's four class queries in 34
 * to 70 seconds, measured. Four in series is three to five minutes, longer
 * than an edge function lives — so compiling a town atomically needed four
 * consecutive fast answers from a free endpoint that rarely gives one. Hudson
 * and Windham never compiled once in eleven weeks.
 *
 * Now a tick fetches what fits in 90 seconds, saves it, and the next tick
 * carries on. The edges below are the ones that would corrupt a town rather
 * than merely fail it, which is why each is asserted.
 */

test('an incomplete tick writes nothing and stamps nothing', () => {
  /*
   * THE EDGE THAT MATTERS MOST. Writing a town from two of its four classes
   * produces a directory missing every office and every amenity, looking
   * complete because every listing in it is real — the same shape of fault as
   * the truncation that cost Manchester 431 features.
   *
   * And the stamp IS the queue mechanism: an unstamped town stays
   * never-compiled, so pickTownToRefresh keeps it at the front and the next
   * tick adds the next class. Stamping early would mark Hudson compiled with
   * nothing written at all.
   */
  const ingest = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');
  const fn = ingest.slice(ingest.indexOf('export async function ingestTerritory'));
  const beforeAliases = fn.slice(0, fn.indexOf('const aliases = await aliasIndex'));
  assert.match(beforeAliases, /if \(!complete\)/, 'the early return must precede any listing work');
  assert.match(beforeAliases, /return outcome;/);

  const routes = readFileSync('supabase/functions/server/exchangeUpkeepRoutes.tsx', 'utf8');
  const run = routes.slice(routes.indexOf('const outcome = await ingestTerritory'));
  const guard = run.indexOf('if (!outcome.complete)');
  /* The UPDATE, not the words — `last_compiled_at` also appears in the comment
     explaining why it is not stamped, which sits above the guard and made the
     first version of this assertion fail against correct code. */
  const stamp = run.indexOf('.update({ last_compiled_at');
  assert.ok(guard > -1, 'the upkeep tick must check completeness');
  assert.ok(guard < stamp, 'the completeness guard must come BEFORE the stamp');
});

test('a resumed town must match on radius, or start again', () => {
  /* A different radius is a different question. Mixing the answers compiles a
     town out of two different areas, which no count would reveal. */
  const ingest = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');
  const readFn = ingest.slice(ingest.indexOf('async function readPartial'));
  assert.match(readFn.slice(0, 900), /radiusMetres\) !== Number\(radiusMetres\)/);
});

test('half-finished progress goes stale rather than being stitched together', () => {
  /* Otherwise a town abandoned mid-way is compiled from this morning's data
     and tonight's, and nothing in the result says so. */
  const ingest = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');
  assert.match(ingest, /PARTIAL_STALE_AFTER_MS/);
  const readFn = ingest.slice(ingest.indexOf('async function readPartial'));
  assert.match(readFn.slice(0, 900), /age > PARTIAL_STALE_AFTER_MS/);
});

test('the saved startedAt is the first class fetched, not the latest tick', () => {
  /*
   * If each tick reset the clock, a town gaining one class per tick would
   * never look stale and the staleness check above would never fire — the
   * guard would exist and do nothing.
   */
  const ingest = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');
  const save = ingest.slice(ingest.indexOf('await kv.set(partialKey(slug)'));
  assert.match(save.slice(0, 300), /startedAt: held\?\.startedAt \?\? new Date\(\)\.toISOString\(\)/);
});

test('the scratch space is cleared before the listing work can fail', () => {
  /* Left behind, it would later be resumed into a town that is already
     compiled. */
  const ingest = readFileSync('supabase/functions/server/exchangeIngestRun.ts', 'utf8');
  const del = ingest.indexOf('kv.del(partialKey(slug))');
  const ret = ingest.indexOf('complete: true');
  assert.ok(del > -1 && ret > -1 && del < ret, 'the clear must happen before the complete return');
});

test('a partial tick does not read as an empty town', () => {
  /* "0 new, 0 filled in" is the exact sentence that made eleven weeks of
     failure look like eleven weeks of an empty town. */
  const upkeep = readFileSync('supabase/functions/server/exchangeUpkeep.ts', 'utf8');
  const describe = upkeep.slice(upkeep.indexOf('export function describeRun'));
  const progressBranch = describe.indexOf('run.progress');
  const counts = describe.indexOf("`${run.created ?? 0} new`");
  assert.ok(progressBranch > -1, 'describeRun must know about progress');
  assert.ok(progressBranch < counts, 'progress must be reported BEFORE the zeroed counts');
  assert.match(describe, /feature classes fetched/);
});

test('a tick asks Overpass for ONE class, not four', () => {
  /*
   * THE COURTESY THE SYNCHRONOUS CODE HAD AND THE FIRST ASYNC VERSION LOST.
   *
   * The old path asked in series, with a note saying why: "this is a shared
   * free endpoint and four simultaneous queries from one caller is not the
   * courtesy its terms ask for." The first async version fired all four at
   * once and the 21:07 tick on 2026-12-08 got four 502s back from an endpoint
   * already at capacity — rude, and likelier to be refused for it.
   *
   * Four hourly ticks fill a town. A town missing since October is not in a
   * hurry.
   */
  const fn = src.slice(src.indexOf('async function fetchTown'));
  const body = fn.slice(0, fn.indexOf('const fetched ='));

  /* Exactly one fire, and it is outside the collect loop. */
  assert.equal((body.match(/await fireOverpass\(/g) || []).length, 1);
  assert.match(body, /const nextToAsk = queries\.find\(/);

  /* The collect loop must not fire — that is what made it four at a time. */
  const loop = body.slice(body.indexOf('for (const { className } of queries)'), body.indexOf('const nextToAsk'));
  assert.equal(loop.includes('fireOverpass'), false, 'the collect loop must not ask for anything');
});
