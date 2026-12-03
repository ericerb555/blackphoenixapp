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

test('EVERY PLATFORM THAT CAN START A HANDSHAKE CAN FINISH ONE', () => {
  /*
   * The list is DERIVED, not typed out here, and that is the whole value of
   * this test. The first version named four providers — the four already in the
   * map — so it asserted that what was there was there, and said nothing about
   * Threads, which `social-media.tsx` could already send a customer away for
   * and could not receive back.
   *
   * Measured 2026-11-30: the social module built a redirect URI for nine
   * platforms and the forwarder knew three. Six could begin an OAuth handshake
   * that was then refused at our own door, after the person had approved on
   * Meta's or LinkedIn's site.
   *
   * So the platforms come from the module that starts the handshakes. A new one
   * added there with no destination here now fails this rather than a customer.
   */
  const social = readFileSync('supabase/functions/server/social-media.tsx', 'utf8');
  const doorway = readFileSync('supabase/functions/social-oauth/index.ts', 'utf8');

  const starts = new Set(
    (social.match(/fbRedirectUri\("([a-z_]+)"\)/g) || [])
      .map((m) => m.replace(/.*"([a-z_]+)".*/, '$1')),
  );
  assert.ok(starts.size >= 5, `expected several platforms, found ${starts.size}`);

  for (const platform of starts) {
    assert.match(
      doorway,
      new RegExp(`\\b${platform}:\\s*'/`),
      `${platform} can start an OAuth handshake but the forwarder has no destination for it`,
    );
  }
});

test('the dynamic platforms are covered too', () => {
  /*
   * LinkedIn passes `fbRedirectUri(platform)` rather than a literal, so the
   * scan above cannot see it — `linkedin` and `linkedin_company` are both real
   * and both come back through here.
   */
  const doorway = readFileSync('supabase/functions/social-oauth/index.ts', 'utf8');
  for (const platform of ['linkedin', 'linkedin_company']) {
    assert.match(doorway, new RegExp(`\\b${platform}:\\s*'/`), platform);
  }
});

test('and it is an allowlist, not a passthrough', () => {
  /*
   * This function is unauthenticated on purpose, so it must only ever forward
   * to paths it names. Building the destination from the provider string would
   * let a caller aim it at another route.
   */
  const doorway = readFileSync('supabase/functions/social-oauth/index.ts', 'utf8');
  assert.match(doorway, /const destination = DESTINATIONS\[provider\]/);
  assert.match(doorway, /if \(!destination\)/, 'an unknown provider is refused');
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

/* ── the scopes Meta will actually accept ────────────────────────────────── */

test('FACEBOOK DOES NOT ASK FOR INSTAGRAM PERMISSIONS', () => {
  /*
   * Eric, 2026-12-03, connecting his Page:
   *
   *   "Invalid Scopes: instagram_basic, instagram_content_publish."
   *
   * Those two need the Instagram product added to the Meta app and a
   * Business-type app, and Meta refuses the WHOLE dialog over them — so two
   * permissions that have nothing to do with posting to a Facebook Page were
   * blocking the Facebook connection entirely.
   */
  const social = readFileSync('supabase/functions/server/social-media.tsx', 'utf8').split('\r\n').join('\n');

  const block = social.slice(
    social.indexOf('const scopes = ['),
    social.indexOf('const authUrl ='),
  );
  assert.ok(block.length > 0, 'the facebook scope list moved — re-read this file');

  assert.match(block, /platform === "instagram"\s*\n?\s*\? \["instagram_basic", "instagram_content_publish"\]/,
    'the Instagram scopes have to be conditional on connecting Instagram');

  /* The Page scopes are what post to Facebook, and they stay unconditional. */
  for (const scope of ['public_profile', 'pages_show_list', 'pages_read_engagement',
    'pages_manage_posts', 'business_management']) {
    assert.ok(block.includes(`"${scope}"`), `${scope} must still be requested`);
  }
});

test('and it does not read a Page field it has no permission for', () => {
  /*
   * `instagram_business_account` needs `instagram_basic`. Asking for a field
   * the token cannot read risks Graph refusing the whole call, which would
   * turn a working Facebook connection into a failed one.
   */
  const social = readFileSync('supabase/functions/server/social-media.tsx', 'utf8').split('\r\n').join('\n');
  assert.match(social, /const pageFields = \[/);
  assert.match(social, /platform === 'instagram'\s*\n?\s*\? \['instagram_business_account/,
    'the IG page field has to be conditional too');
});

/* ── and the screen must not claim a connection the server does not have ──── */

test('THE HUB NEVER FABRICATES A CONNECTION', () => {
  /*
   * Eric connected his Page on 2026-12-03 and it saved properly. Reading the
   * code around that flow turned up the opposite failure waiting to happen.
   *
   * `SocialMediaHub` had a fallback for a reply it could not parse: it built
   * its own Facebook authorise URL from an app id hardcoded in the bundle,
   * asked for `public_profile` ALONE — which cannot post to a Page — then
   * polled for the popup closing and announced "Facebook connected
   * successfully!", writing `connected: true` to localStorage.
   *
   * Closing a window is not consenting. That marked the account connected when
   * the user cancelled, when they never signed in, and when the token could not
   * have posted anyway — with no server record, so every later publish would
   * fail against an account the screen insisted was live.
   */
  const hub = readFileSync('src/app/components/SocialMediaHub.tsx', 'utf8').split('\r\n').join('\n');

  assert.ok(!/markConnected/.test(hub),
    'nothing may write a connected account from the browser');
  assert.ok(!/popup\.closed/.test(hub),
    'a closed window is not a granted permission');
  assert.ok(!/27556978723912796/.test(hub),
    'the app id belongs in Supabase secrets, not in the bundle');
  assert.ok(!/facebook\.com\/v\d+\.\d+\/dialog\/oauth/.test(hub),
    'the authorise URL is the server’s to build — it is the only place that'
    + ' knows which scopes this app may ask for');
});

test('AN EMPTY ANSWER FROM THE SERVER IS AN ANSWER', () => {
  /*
   * The cache was read first and the server merged OVER it, but only
   * `if (Object.keys(data.accounts).length > 0)` — so "nothing is connected"
   * was indistinguishable from "we could not ask", and a stale entry survived
   * for ever. Absent is not zero, the same fault this codebase keeps finding.
   * Nothing cleared the cache on disconnect either, so there was no way back.
   */
  const hub = readFileSync('src/app/components/SocialMediaHub.tsx', 'utf8').split('\r\n').join('\n');
  const load = hub.slice(
    hub.indexOf('const loadConnectedAccounts'),
    hub.indexOf('const connectPlatform'),
  );
  assert.ok(load.length > 0, 'loadConnectedAccounts moved — re-read this file');

  assert.ok(!/Object\.keys\(data\.accounts\)\.length > 0/.test(load),
    'an empty list from the server must not be treated as no reply');
  assert.ok(!/setAccounts\(prev =>/.test(load),
    'the server replaces the cache rather than being merged on top of it');
  assert.match(load, /if \(!res\.ok\) return;/,
    'a failed request is the one case that keeps the cache');
  assert.match(load, /localStorage\.setItem\(brandKey, JSON\.stringify\(fromServer\)\)/,
    'and the cache is rewritten from the server, so a disconnect clears it');
});

/* ── asking for Instagram and getting Facebook is a failure ──────────────── */

test('AN INSTAGRAM CONNECT THAT STORES NO INSTAGRAM MUST REPORT FAILURE', () => {
  /*
   * Eric, 2026-12-03, once Meta finally granted the scopes: the window said
   * "✅ Connected! The Black Phoenix Company is now connected." and the store
   * held only a `facebook` entry — no `igUserId`, no instagram account at all,
   * because the Page had no Instagram Business account linked.
   *
   * The code DID detect it. It appended "(Instagram linked)" on success and
   * said nothing on failure, which is not a message — it reported `ok: true`
   * either way, so the browser got a green tick and a postMessage of
   * `social_connected` for a connection that did not exist.
   */
  const social = readFileSync('supabase/functions/server/social-media.tsx', 'utf8')
    .split('\r\n').join('\n');

  const guard = social.slice(
    social.indexOf('if (platform === "instagram" && !ig?.id)'),
    social.indexOf('const linkedIg ='),
  );
  assert.ok(guard.length > 0,
    'an instagram connection that found no IG account has to be caught');
  assert.match(guard, /callbackHtml\(platform, false,/,
    'and reported as a FAILURE — ok:false, so the page posts social_error');

  /* Both causes are named: they look identical and the fix differs. */
  assert.match(guard, /personal/i, 'a personal account yields a null field even when linked');
  assert.match(guard, /Linked accounts/i, 'and the other cause is nothing linked at all');

  /*
   * The Facebook half genuinely did succeed and is saved, so the message must
   * not imply the whole thing failed.
   */
  assert.match(guard, /connected on Facebook/i);

  /* The guard has to sit AFTER the save, or it would discard a real Page. */
  assert.ok(social.indexOf('await saveAccounts(userId, accounts)')
          < social.indexOf('if (platform === "instagram" && !ig?.id)'),
    'the Facebook connection is real and must be stored before we report');
});

test('a facebook connection is still a success when the Page has no Instagram', () => {
  /*
   * The guard is narrowed to `platform === "instagram"` on purpose. Somebody
   * connecting FACEBOOK has no reason to be told off about Instagram, and
   * failing their connection over it would be a regression.
   */
  const social = readFileSync('supabase/functions/server/social-media.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(social, /if \(platform === "instagram" && !ig\?\.id\)/,
    'the failure is conditional on instagram having been what was asked for');
  assert.match(social, /const linkedIg = ig\?\.id \? " \(Instagram linked\)" : "";/,
    'and the facebook path still reports success either way');
});
