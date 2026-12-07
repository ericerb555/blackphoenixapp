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

test('the proxy is the ONLY door, and the reason is recorded', () => {
  /*
   * SETTLED BY MEASUREMENT, 2026-12-06. A direct fallback was added purely to
   * find out whether the hop was still needed, and the 01:07 tick answered
   * "Overpass refused 406: it refused the request as unidentified". Confirmed
   * from outside with four requests: User-Agent alone gets 200, no User-Agent
   * gets 406, and `Accept: application/json` is harmless either way.
   *
   * So this runtime does not send our agent and the Worker is the only reason
   * any of this works. The fallback was REMOVED rather than left in place:
   * it could never succeed, it spent a doomed request on a free endpoint, and
   * its 406 read as "the Worker is not deployed" when the Worker is fine.
   */
  assert.match(src, /This runtime does not send our User-Agent/);
  assert.match(src, /406 Not Acceptable/);

  /* And it is gone, not merely unused. */
  assert.equal(src.includes('OVERPASS_DIRECT'), false, 'the dead endpoint constant should be gone');
  assert.equal(src.includes('"direct"'), false, 'the dead route should be gone');
  assert.equal((src.match(/fetch\(/g) || []).length, 1, 'exactly one outbound fetch in this file');
});

test('a transient refusal is asked again, a meaningful one is not', () => {
  /*
   * Overpass refuses with 502 in about 350 MILLISECONDS and answers in 34 to
   * 70 seconds when it works — three instant 502s were measured minutes after
   * a successful 35-second query. Its own 502 text asks for exponential
   * backoff, and retrying is cheap precisely because the failure is instant.
   * Before this, one 502 ended the tick for an hour.
   */
  const from = src.indexOf('const WORTH_RETRYING');
  const set = src.slice(from, src.indexOf(']);', from) + 3);
  for (const status of [502, 503, 504, 520, 521, 522, 523, 524]) {
    assert.ok(set.includes(String(status)), `${status} is "come back later" and must be retried`);
  }
  /* The two that must NOT be: asking again sooner is the wrong answer to
     being rate-limited, and an unidentified caller stays unidentified. */
  assert.equal(set.includes('429'), false, '429 means we are asking too often');
  assert.equal(set.includes('406'), false, '406 means unidentified, which a retry cannot change');
});

test('the retry is bounded and the endpoint can overrule the schedule', () => {
  const backoff = src.match(/OVERPASS_RETRY_BACKOFF_MS = \[([^\]]+)\]/);
  assert.ok(backoff, 'the backoff schedule must be declared, not inlined');
  const steps = backoff[1].split(',').map((n) => Number(n.replace(/[_\s]/g, '')));
  assert.ok(steps.length >= 2 && steps.length <= 5, 'a few attempts, not a hammer');
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(steps[i] > steps[i - 1], 'the waits must grow, which is what backoff means');
  }
  /* Total retry cost must stay small against a 34-70s success. */
  assert.ok(steps.reduce((a, b) => a + b, 0) < 20_000, 'the whole retry budget stays under 20s');

  /* Retry-After wins when given, capped so a hint cannot hold a tick open. */
  assert.match(src, /retryAfterMs/);
  assert.match(src, /Math\.min\(seconds, 30\)/);
});

test('a failure says how many times it asked', () => {
  /* A one-off refusal and an endpoint that refused every attempt are
     different problems. */
  assert.match(src, /asked \$\{attempt \+ 1\} times/);
});

test('the Overpass phase has a budget smaller than four query timeouts', () => {
  /*
   * Four classes at 90 seconds each permits a six-minute run, which is longer
   * than an edge function lives. A run killed by the runtime reports NOTHING —
   * it leaves the scheduled-run row saying `running` for ever and no entry in
   * the private log, the least diagnosable failure this path has.
   */
  const perQuery = Number(src.match(/OVERPASS_TIMEOUT_MS = ([\d_]+)/)?.[1].replace(/_/g, ''));
  const phase = Number(src.match(/OVERPASS_PHASE_BUDGET_MS = ([\d_]+)/)?.[1].replace(/_/g, ''));
  assert.ok(perQuery > 0 && phase > 0, 'both ceilings must exist');
  assert.ok(phase < perQuery * 4, 'the phase budget must bite before four full query timeouts');

  /* And it is checked BEFORE starting a class: beginning a 90-second query
     with ten seconds left is how a run gets killed instead of reporting. */
  const loop = src.slice(src.indexOf('for (const { className, query } of queries)'));
  const beforeAsk = loop.slice(0, loop.indexOf('await askOverpass'));
  assert.match(beforeAsk, /OVERPASS_PHASE_BUDGET_MS/);
});

test('running out of budget STOPS the tick rather than failing it', () => {
  /*
   * This threw when it first landed, which was wrong: a tick that fetched two
   * of four classes did its work and should say so. Throwing made the run a
   * failure, put the Exchange on the needs-you list for working correctly, and
   * threw away the two classes it had paid 90 seconds for.
   *
   * Now it breaks, saves, and reports progress. Only an actual error is an
   * error.
   */
  const loop = src.slice(src.indexOf('for (const { className, query } of queries)'));
  const budgetCheck = loop.slice(loop.indexOf('OVERPASS_PHASE_BUDGET_MS'));
  assert.match(budgetCheck.slice(0, 80), /break;/, 'the budget must stop the loop, not throw');
  assert.equal(
    src.includes('Overpass is answering too slowly'), false,
    'the old throw-on-budget message should be gone, not left beside the new path',
  );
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
