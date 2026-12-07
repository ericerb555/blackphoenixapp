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

test('the proxy is still tried FIRST', () => {
  /* It exists to add a User-Agent this runtime was believed unable to send. If
     that is still true, a direct call earns a 406 and nothing else — so the
     working path has to stay the default. The fallback is for when the proxy
     has already failed. */
  const ask = src.slice(src.indexOf('async function askOverpass'));
  const firstAttempt = ask.slice(0, ask.indexOf('HOP_BROKE'));
  assert.match(firstAttempt, /overpassAttempt\(query, "proxy"\)/);
  assert.equal(firstAttempt.includes('"direct"'), false, 'the direct door must not be tried first');
});

test('only the Cloudflare range triggers the fallback', () => {
  /*
   * THE DISCRIMINATION THAT MATTERS. 520-524 are Cloudflare's own and Overpass
   * is not behind Cloudflare, so one of those on the proxy path is evidence
   * about the hop. A 429 or a 406 is Overpass talking, and asking it again by
   * another door would be rude at best and get the project blocked at worst.
   */
  /* Just the literal, not 200 characters of whatever follows it — the first
     version of this test read a neighbouring comment and failed on a 401
     mentioned there. */
  const from = src.indexOf('const HOP_BROKE');
  const set = src.slice(from, src.indexOf(']);', from) + 3);
  for (const status of [520, 521, 522, 523, 524]) {
    assert.ok(set.includes(String(status)), `${status} must trigger the fallback`);
  }
  for (const status of [429, 406, 401, 405, 503]) {
    assert.equal(set.includes(String(status)), false,
      `${status} is Overpass or our Worker talking, and must NOT be retried by another door`);
  }
});

test('the fallback retries ONCE, not in a loop', () => {
  /* A free endpoint. If the direct door also fails, that is worth recording
     rather than hammering it. */
  const ask = src.slice(src.indexOf('async function askOverpass'), src.indexOf('async function fetchTown'));
  assert.equal((ask.match(/overpassAttempt\(query, "direct"\)/g) || []).length, 1);
  assert.doesNotMatch(ask, /for \(|while \(/, 'no retry loop around a shared free endpoint');
});

test('the direct call sends the SAME agent as the Worker', () => {
  /* `cloudflare/origin-proxy.js` says why: Overpass rates and blocks by
     client, and two agents from one project is two things to be blocked for. */
  const worker = readFileSync('cloudflare/origin-proxy.js', 'utf8');
  const agent = worker.match(/'(PhoenixExchange\/[^']+)'/);
  assert.ok(agent, 'the Worker no longer declares an agent');
  assert.ok(src.includes(agent[1]), 'the direct call must send the Worker\u2019s exact agent string');
});

test('a failure says which door it came through', () => {
  /* A failure through the proxy and a failure direct send somebody to
     different files. */
  assert.match(src, /asked directly, the proxy having failed first/);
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
  const loop = src.slice(src.indexOf('for (const { className, query } of overpassClassQueries'));
  const beforeAsk = loop.slice(0, loop.indexOf('await askOverpass'));
  assert.match(beforeAsk, /OVERPASS_PHASE_BUDGET_MS/);
});

test('running out of budget names what it got, not just that it failed', () => {
  /* "It answers, but not fast enough" is a different problem from "it refused
     us", and the next person needs to be sent to the right one. */
  const msg = src.slice(src.indexOf('Overpass is answering too slowly'));
  assert.match(msg.slice(0, 500), /of 4 classes/);
  assert.match(msg.slice(0, 500), /done\.join/);
});
