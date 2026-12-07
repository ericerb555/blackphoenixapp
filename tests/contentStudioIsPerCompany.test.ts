/**
 * One brand kit per company, not one for all of them.
 *
 * Eric, 2026-12-06: *"black phoenix builds is the construction and junk. the
 * black phoenix company is ecommerce"* — two of his own companies, two
 * genuinely different brands.
 *
 * Until that day `content-studio.tsx` held three keys with no company in them:
 *
 *     content_studio:brand_kit
 *     content_studio:pack:<id>
 *     content_studio:plan
 *
 * `loadBrandContext` feeds the brand kit into the reel writer, the composer,
 * the SEO engine and Creative Studio. So whichever company you were working
 * in, the copy came out in the voice of whoever edited the kit last — and with
 * two companies that had nearly the same name, nothing on screen would have
 * looked wrong. The CMS router beside this one has been company-scoped all
 * along; this half never was.
 *
 * These assertions read the source rather than running the router, because the
 * router needs Deno, a staff session and a KV store. What they pin is the
 * shape: that a company reaches the key, and that the generators ask for one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = 'supabase/functions/server/content-studio.tsx';
const source = readFileSync(SRC, 'utf8');
/* Comments quote the old global keys to explain them, so they are stripped. */
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/\/\/[^\n]*/g, ' ');

test('EVERY STORE IS KEYED BY COMPANY', () => {
  for (const builder of ['brandKeyFor', 'packPrefixFor', 'planKeyFor']) {
    assert.match(code, new RegExp(`const ${builder} = \\(companyId: string\\)`),
      `${builder} must take the company`);
    assert.match(code, new RegExp(`\\\`content_studio:\\$\\{companyId\\}:`),
      'the company must appear in the key itself');
  }
});

test('NO STORE IS READ OR WRITTEN WITHOUT A COMPANY GOING IN', () => {
  /*
   * The failure this catches is a single missed call site. One `kv.get` left on
   * a bare global key would keep serving one company's voice to another, and
   * nothing would error — the copy would just be wrong.
   */
  for (const bare of [
    'kv.get(LEGACY_BRAND_KEY)', 'kv.set(LEGACY_BRAND_KEY',
    'kv.get(LEGACY_PLAN_KEY)', 'kv.set(LEGACY_PLAN_KEY',
    'getByPrefix(LEGACY_PACK_PREFIX)',
  ]) {
    assert.ok(!code.includes(bare), `${bare} bypasses the per-company key`);
  }
  /* And the legacy names exist only as the fallback the builders return. */
  assert.match(code, /companyId \? `content_studio:\$\{companyId\}:brand_kit` : LEGACY_BRAND_KEY/);
});

test('the company is resolved once, from query or body', () => {
  assert.match(code, /c\.set\("studioCompany", id\)/, 'middleware must store it');
  assert.match(code, /c\.req\.query\("companyId"\)/, 'read from the query string');
  assert.match(code, /body\?\.companyId \|\| body\?\.company_id/, 'and from either spelling in the body');
  assert.match(
    code, /const studioCompany = \(c: any\): string/,
    'routes must read it through one accessor rather than each parsing the request',
  );
});

test('EVERY GENERATOR ASKS FOR THE COMPANY — none left on the global kit', () => {
  /*
   * `loadBrand()` and `loadBrandContext()` with empty parentheses is exactly
   * the bug: it compiles, it returns the shared kit, and the output is in the
   * wrong brand's voice.
   */
  assert.ok(
    !/await loadBrand\(\)/.test(code),
    'a loadBrand() with no company is a generator writing in whatever voice was saved last',
  );
  assert.ok(
    !/await loadBrandContext\(\)/.test(code),
    'same for loadBrandContext()',
  );
  const threaded = (code.match(/loadBrand(?:Context)?\(studioCompany\(c\)\)/g) || []).length;
  assert.ok(threaded >= 8, `expected every route to thread the company, found ${threaded}`);
});

test('the outside callers pass a company too', () => {
  /*
   * The SEO engine and Creative Studio import these loaders and have no company
   * of their own, so they read it off the request. If they stop, an article for
   * Builds starts sounding like the ecommerce side again.
   */
  const seo = readFileSync('supabase/functions/server/seo-engine.tsx', 'utf8');
  assert.match(seo, /loadBrandContext\(String\(body\.companyId \|\| body\.company_id \|\| ""\)\)/);

  const creative = readFileSync('supabase/functions/server/creative-studio.tsx', 'utf8');
  assert.match(creative, /loadBrandVisual\(String\(body\.companyId \|\| body\.company_id \|\| ""\)\)/);
});

test('a request that names no company is logged rather than silently shared', () => {
  /*
   * The legacy fallback is deliberate — removing it would unbrief every caller
   * that has not learned to send a company, and an unbriefed generator does not
   * fail, it writes generic copy. But it must be visible, or it becomes
   * permanent.
   */
  assert.match(code, /named no company; using the shared legacy brand kit/);
});
