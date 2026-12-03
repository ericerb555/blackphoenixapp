/**
 * A platform outage names itself instead of looking like a regression.
 *
 * Supabase posted an incident on 2026-12-01 — *"Auth Service Not Starting
 * Correctly after Restore Operations"*. This project was not affected, but the
 * failure it describes is one nothing here could recognise: every call in the
 * app carries a session token, so when Auth is down the screens render empty
 * and the server answers "Sign in required." to everything. From the browser
 * that is identical to a release that broke authorisation.
 *
 * So the smoke sweep asks, and says which it is.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. every answer a health endpoint can give is classified
 *   2. being offline is not reported as an outage
 *   3. a 200 from something that is not GoTrue is not reported as healthy
 *   4. the check cannot fail the run, and cannot change the line precommit
 *      parses
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anonKeyFrom, authLine, authVerdict, authVersion, checkAuth, projectRefFrom } from '../scripts/platformHealth.mjs';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const GOTRUE = '{"version":"v2.199.0","name":"GoTrue","description":"GoTrue is a user registration and authentication API"}';

/* ── the verdict ─────────────────────────────────────────────────────────── */

test('GoTrue answering is up, and the version is read', () => {
  assert.equal(authVerdict({ status: 200, body: GOTRUE }), 'up');
  assert.equal(authVersion(GOTRUE), 'v2.199.0');
});

test('a 5xx is the outage — that is the restore case', () => {
  assert.equal(authVerdict({ status: 500, body: '' }), 'down');
  assert.equal(authVerdict({ status: 503, body: 'upstream unavailable' }), 'down');
});

test('no answer at all is NOT reported as an outage', () => {
  /*
   * A train, a hotel wifi, a DNS failure. Saying "Auth is down" here would
   * send somebody to status.supabase.com over their own network, so the line
   * has to carry both readings.
   */
  assert.equal(authVerdict({ status: 0, body: '' }), 'unreachable');
  assert.equal(authVerdict({}), 'unreachable');
  const line = authLine('unreachable');
  assert.match(line, /offline/, 'the offline reading is missing');
});

test('a 200 from something that is not GoTrue is not healthy', () => {
  /* A captive portal answers 200 to everything. */
  assert.equal(authVerdict({ status: 200, body: '<html>Sign in to the wifi</html>' }), 'unexpected');
  assert.match(authLine('unexpected'), /unverified/);
});

test('reachable but refusing is its own answer', () => {
  assert.equal(authVerdict({ status: 404, body: '' }), 'refusing');
  assert.equal(authVerdict({ status: 403, body: '' }), 'refusing');
});

test('the outage line sends the reader to the platform, not to their diff', () => {
  const line = authLine('down');
  assert.match(line, /not your change/i, 'the line invites exactly the wrong next move');
  assert.match(line, /status\.supabase\.com/);
});

/* ── asking ──────────────────────────────────────────────────────────────── */

test('it asks the right project, read from the generated info file', () => {
  const ref = projectRefFrom(read('src/app/utils/supabase/info.tsx'));
  assert.match(ref, /^[a-z0-9]{10,}$/, 'the project ref did not parse out of info.tsx');
});

test('a throw from fetch is an answer, not a crash', async () => {
  const health = await checkAuth({
    ref: 'nowhere',
    fetchImpl: () => { throw new Error('getaddrinfo ENOTFOUND'); },
  });
  assert.equal(health.verdict, 'unreachable');
});

test('it reads the health endpoint of the project it was given', async () => {
  let asked = '';
  const health = await checkAuth({
    ref: 'abcdefghij',
    fetchImpl: async (url: string) => {
      asked = String(url);
      return { status: 200, text: async () => GOTRUE } as any;
    },
  });
  assert.equal(asked, 'https://abcdefghij.supabase.co/auth/v1/health');
  assert.equal(health.verdict, 'up');
  assert.equal(health.version, 'v2.199.0');
});

test('no ref means no request', async () => {
  let called = false;
  const health = await checkAuth({ ref: '', fetchImpl: async () => { called = true; return {} as any; } });
  assert.equal(called, false);
  assert.equal(health.verdict, 'unreachable');
});

/* ── and it cannot break the sweep ───────────────────────────────────────── */

test('the sweep prints it AFTER the line precommit parses, and not instead of it', () => {
  const smoke = read('scripts/smoke.mjs');
  const resultAt = smoke.indexOf('rendered, ${hung.length} did not report');
  const authAt = smoke.indexOf('authLine(health.verdict');
  assert.ok(resultAt > 0, 'the result line has moved — precommit parses that sentence');
  assert.ok(authAt > resultAt, 'the auth line is printed before the result line');
});

test('the check cannot fail the run', () => {
  const smoke = read('scripts/smoke.mjs');
  /* Wrapped, so a throw in the check cannot end the sweep. */
  assert.match(smoke, /try \{\s*const info = readFileSync\(/);
  assert.match(smoke, /checkAuth\(\{ ref: projectRefFrom\(info\), key: anonKeyFrom\(info\) \}\)/);
  /* And the exit code is still decided by the pages alone. */
  assert.match(smoke, /process\.exit\(threw\.length \? 1 : 0\)/);
});

test('the key goes with the request, or the gateway answers before GoTrue does', async () => {
  /*
   * The first version of this check sent no key and reported a healthy project
   * as "refusing": /auth/v1/health is behind the same gateway as everything
   * else, and an unkeyed request is 401 before GoTrue is reached.
   */
  const key = anonKeyFrom(read('src/app/utils/supabase/info.tsx'));
  assert.match(key, /^ey/, 'the publishable key did not parse out of info.tsx');

  let sent: any = null;
  await checkAuth({
    ref: 'abcdefghij',
    key,
    fetchImpl: async (_url: string, opts: any) => {
      sent = opts;
      return { status: 200, text: async () => GOTRUE } as any;
    },
  });
  assert.equal(sent?.headers?.apikey, key);
});
