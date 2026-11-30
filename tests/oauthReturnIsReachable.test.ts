/**
 * A browser coming back from Facebook has nobody signed in.
 *
 * MEASURED IN PRODUCTION, 2026-11-30: seven `social_oauth_state:` records and
 * ZERO connected social accounts. Every attempt started, the user approved on
 * Facebook, and nothing came back.
 *
 * TWO GATES, AND ONLY ONE OF THEM WAS OPENED
 *
 * `make-server-3eae23a6` runs with `verify_jwt: true`, so Supabase refuses a
 * tokenless request before the function starts. The `social-oauth` function
 * exists to solve that: deployed with `verify_jwt: false`, it forwards the
 * return with the publishable key attached. That part was right, and the
 * function is live.
 *
 * But the key it attaches is the ANON key, and `authTier` inside the server had
 * no entry for `/social/callback/` — so the path fell through to the `user`
 * tier and the middleware answered "Sign in required." to a request that by
 * definition has nobody signed in. The outer gate was open and the inner one
 * was still shut. Confirmed by calling the live URL with no token:
 *
 *     GET /functions/v1/social-oauth/facebook → 401 {"error":"Sign in required."}
 *
 * WHY THESE ARE SOURCE-TEXT ASSERTIONS
 *
 * `authTier` and its lists live in `index.tsx`, a Deno file the test runner
 * cannot import. The lists are plain string arrays, so reading them is honest —
 * and what has to be asserted is membership, which is exactly what they hold.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
  .split('\r\n').join('\n');

/** One of the tier lists, by name. */
function list(name: string): string {
  const from = server.slice(server.indexOf(`const ${name}`));
  const body = from.slice(0, from.indexOf('];'));
  assert.ok(body.length > 50, `${name} not found`);
  return body;
}

test('THE OAUTH RETURN PATHS ARE PUBLIC ON GET', () => {
  const publicGet = list('PUBLIC_GET_PREFIXES');
  assert.match(publicGet, /'\/social\/callback\/'/,
    'a browser back from Facebook carries no token; without this it gets "Sign in required."');
  assert.match(publicGet, /'\/search-console\/callback'/,
    'Google returns the same way, for the same reason');
});

test('and they are NOT in the all-methods public list', () => {
  /*
   * A redirect is a GET. Exempting every method would open the same path to
   * POSTs that nothing here needs — the narrower list is the right one, and
   * `junkSlots.test.ts` asserts the same distinction for the estimate portal.
   */
  const allMethods = list('PUBLIC_PREFIXES');
  assert.ok(!/'\/social\/callback/.test(allMethods), 'GET-only, not every method');
  assert.ok(!/'\/search-console\/callback/.test(allMethods), 'GET-only, not every method');
});

test('THE FORWARDER STILL HOLDS NO SECRETS', () => {
  /*
   * The reason it is safe for this doorway to be open: it decides nothing. The
   * state check, the app secret and the token exchange stay in the social
   * module. If this function ever starts reading secrets, the argument for
   * leaving it unauthenticated stops holding.
   */
  const doorway = readFileSync('supabase/functions/social-oauth/index.ts', 'utf8');
  assert.ok(!/FACEBOOK_APP_SECRET/.test(doorway), 'the app secret must not reach the open function');
  assert.ok(!/SERVICE_ROLE/.test(doorway), 'nor the service-role key');
  assert.match(doorway, /SUPABASE_ANON_KEY/, 'it forwards with the publishable key');
});

test('every provider it forwards has a destination', () => {
  // A provider in the redirect URI with no destination would 404 after the
  // customer had already approved on the provider's site.
  const doorway = readFileSync('supabase/functions/social-oauth/index.ts', 'utf8');
  for (const provider of ['facebook', 'instagram', 'tiktok', 'google']) {
    assert.match(doorway, new RegExp(`${provider}:\\s*'/`), provider);
  }
});

test('the destinations are covered by the public prefixes', () => {
  /*
   * The whole bug in one assertion: the forwarder names where it sends each
   * return, and every one of those has to be reachable with only the anon key.
   * `/social/callback/` covers three of them by prefix.
   */
  const publicGet = list('PUBLIC_GET_PREFIXES');
  const exempt = (path: string) => (publicGet.match(/'(\/[^']*)'/g) || [])
    .map((q) => q.slice(1, -1))
    .some((prefix) => path.startsWith(prefix));

  for (const path of [
    '/social/callback/facebook',
    '/social/callback/instagram',
    '/social/callback/tiktok',
    '/search-console/callback',
  ]) {
    assert.ok(exempt(path), `${path} would answer "Sign in required." to a redirect`);
  }
});
