/**
 * THE SERVICE WORKER IS ALLOWED TO LIVE AGAIN, AND MAY CACHE ALMOST NOTHING.
 *
 * Eric, 2026-12-20: *"fix the pwa"*.
 *
 * For most of this app's life `index.html` force-unregistered every service
 * worker and deleted every cache on each page load, under the comment "Causes
 * caching issues". It did stop stale builds. It also meant web push could never
 * hold a subscription — `pushNotifications.ts` registers `/sw.js`, and the next
 * load discarded it — and production settled the argument: **zero
 * `push_subscription:` rows in `kv_store_57095a78`, ever.**
 *
 * Removing the sledgehammer is only safe because the stale-build problem moved
 * into `sw.js`, and these tests are what keep it there. The one rule that
 * matters: THE DOCUMENT IS NEVER SERVED FROM CACHE. A phone pinned to an old
 * build with nothing in the console is the failure this app has actually been
 * bitten by, and a cache-first navigation handler is how it would come back.
 *
 * Note that `vercel.json` admits the inline scripts in `index.html` by sha256,
 * so editing that block by a byte silently stops it running. That hash is
 * checked against the real file by `sensitivePageScripts.test.ts`; it is not
 * re-checked here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const html = read('index.html');
const sw = read('public/sw.js');
const manifest = JSON.parse(read('public/manifest.json'));

/* ── the sledgehammer is gone, and the worker is registered ──────────────── */

test('the page no longer unregisters every worker on every load', () => {
  /* The exact text of the block that made push impossible. If it comes back,
     so does a feature that cannot work and nobody can see failing. */
  assert.ok(!/FORCE UNREGISTER ALL SERVICE WORKERS/.test(html));
  assert.ok(!/FORCE CLEAR ALL CACHES/.test(html));
});

test('the page registers the worker', () => {
  assert.match(html, /navigator\.serviceWorker\.register\('\/sw\.js'\)/);
});

test('unregistering is reachable, but only when it is asked for', () => {
  /*
   * The hatch is a URL rather than a deploy: /?nosw=1 turns the worker off and
   * is remembered, /?sw=1 turns it back on. A phone in trouble should not need
   * a query string on every load to stay out of it.
   */
  assert.match(html, /bp-sw-off/);
  assert.match(html, /asked\.has\('nosw'\)/);
  assert.match(html, /asked\.has\('sw'\)/);

  /* Every unregister must sit inside the `off` branch. Checked by position:
     the branch opens before them and the function returns at its end. */
  const branch = html.slice(html.indexOf('if (off) {'), html.indexOf("console.log('[pwa] service worker is OFF"));
  assert.match(branch, /getRegistrations\(\)/);
  assert.match(branch, /caches\.delete\(n\)/);
  const before = html.slice(0, html.indexOf('if (off) {'));
  assert.ok(!/unregister\(\)/.test(before), 'something unregisters before the flag is consulted');
});

test('registration waits for load, so it never competes with the first render', () => {
  assert.match(html, /window\.addEventListener\('load', function \(\) \{\s*\n\s*navigator\.serviceWorker\.register/);
});

test('a browser without service workers is left alone', () => {
  assert.match(html, /if \(!\('serviceWorker' in navigator\)\) return;/);
});

test('private mode does not break the page', () => {
  /* localStorage throws in some browsers rather than returning null. */
  const guard = html.slice(html.indexOf('try {'), html.indexOf('if (off) {'));
  assert.match(guard, /catch \(e\) \{/);
});

/* ── the one rule that matters ───────────────────────────────────────────── */

test('the document is NEVER served from cache', () => {
  /*
   * This is the whole licence for removing the unregister block. Lose it and a
   * deploy stops reaching the phones that already have the worker, which is
   * precisely the bug the sledgehammer existed to prevent.
   */
  assert.match(sw, /if \(req\.mode === 'navigate'\) return;/);
  assert.match(sw, /THE DOCUMENT IS NEVER CACHED/);
});

test('only the build output is cached', () => {
  assert.match(sw, /pathname\.startsWith\('\/assets\/'\)/);
  /* Vite stamps every build with a fresh name, so a cached asset can never be
     the wrong version of anything — see vite.config.ts entryFileNames. */
  const vite = read('vite.config.ts');
  assert.match(vite, /entryFileNames: `assets\/\[name\]-\[hash\]-\$\{Date\.now\(\)\}\.js`/);
});

test('writes and other origins go straight to the network', () => {
  assert.match(sw, /if \(req\.method !== 'GET'\) return;/);
  assert.match(sw, /origin !== self\.location\.origin\) return;/);
});

test('nothing but a clean same-origin 200 is stored', () => {
  /* Caching an error or a redirect would serve it back for the life of the
     cache, which is far worse than one failed request. */
  assert.match(sw, /if \(res && res\.ok && res\.type === 'basic'\)/);
});

test('a full disk fails the write, not the request', () => {
  assert.match(sw, /cache\.put\(req, res\.clone\(\)\)\.catch\(\(\) => \{\}\)/);
});

test('a cache bump is an eviction, not a second copy', () => {
  assert.match(sw, /const CACHE = 'bp-assets-v\d+';/);
  const activate = sw.slice(sw.indexOf("addEventListener('activate'"), sw.indexOf("addEventListener('push'"));
  assert.match(activate, /keys\.filter\(k => k !== CACHE\)\.map\(k => caches\.delete\(k\)\)/);
  assert.match(activate, /clients\.claim\(\)/);
});

test('push still works, which is the reason any of this was done', () => {
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /showNotification/);
  assert.match(sw, /addEventListener\('notificationclick'/);
});

/* ── installable ─────────────────────────────────────────────────────────── */

test('the manifest is installable and branded', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.theme_color, '#ea580c', 'Black Phoenix orange');
  assert.equal(manifest.background_color, '#0a0a0a');
  const sizes = manifest.icons.map((i: any) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(manifest.icons.some((i: any) => i.purpose === 'maskable'),
    'no maskable icon; Android draws a white box around the logo');
});

test('iOS is told it may run full screen', () => {
  /* Eric tests from an iPhone first; without these the home-screen icon opens
     Safari chrome instead of the app. */
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.json" \/>/);
});
