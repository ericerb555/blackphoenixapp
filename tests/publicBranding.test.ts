/**
 * THE LOGO COMES FROM THE SERVER, SO A CUSTOMER CAN SEE IT.
 *
 * Eric, 2026-12-20: *"fix the logo so customers can see it"*.
 *
 * The header decided its logo by reading `company_logo_variants` out of browser
 * localStorage, and the only writer of that key is the Companies tab of the
 * owner dashboard. So the logo appeared for exactly one person: whoever had
 * last opened that tab, in that browser, on that device. Every customer saw
 * none, and nothing failed or logged, because a header with no logo looks
 * exactly like a logo nobody uploaded.
 *
 * A perfectly good public URL had been in the companies table the whole time —
 * measured before building anything: both company rows hold an `https://`
 * storage URL and both answer 200 with `image/png`.
 *
 * These tests hold the two halves: the server picks a company deterministically
 * and never fails, and the client actually asks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  pickCompany, brandingFrom, emptyBranding, usableLogo, hasLogo,
  CACHE_HEADER, PUBLIC_COMPANY_KEY, DEFAULT_PRIMARY,
} from '../supabase/functions/server/publicBranding.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const route = read('supabase/functions/server/public-branding.tsx');
const client = read('src/app/lib/publicBranding.ts');
const app = read('src/app/App.tsx');
const docHeader = read('src/app/components/branding/CompanyHeader.tsx');
const index = read('supabase/functions/server/index.tsx');

/* ── what counts as a logo ───────────────────────────────────────────────── */

test('an empty string is not a logo, which is how the table stores "unset"', () => {
  /* Several rows really do hold `logo_square: ""`. A falsy check alone would
     be enough for that, but the shape is checked too so nothing unusable is
     handed to an <img> that then fails silently. */
  assert.equal(usableLogo(''), '');
  assert.equal(usableLogo('   '), '');
  assert.equal(usableLogo(null), '');
  assert.equal(usableLogo(undefined), '');
  assert.equal(usableLogo(123), '');
});

test('https and data URIs are logos, anything else is not', () => {
  assert.equal(usableLogo('https://x/logo.png'), 'https://x/logo.png');
  assert.equal(usableLogo(' https://x/logo.png '), 'https://x/logo.png');
  assert.equal(usableLogo('data:image/png;base64,AA'), 'data:image/png;base64,AA');
  /* Insecure or relative would load as a broken image on a secure page. */
  assert.equal(usableLogo('http://x/logo.png'), '');
  assert.equal(usableLogo('/logo.png'), '');
  assert.equal(usableLogo('javascript:alert(1)'), '');
});

/* ── which company ───────────────────────────────────────────────────────── */

const withLogo = (id: string) => ({ id, company_name: id, logo_primary: `https://x/${id}.png` });
const withoutLogo = (id: string) => ({ id, company_name: id, logo_primary: '' });

test('the oldest company that actually has a logo wins', () => {
  /*
   * Oldest-with-a-logo rather than merely oldest: a licensee who has not
   * uploaded one yet must not blank the public site by existing.
   */
  const rows = [withoutLogo('new-licensee'), withLogo('house'), withLogo('other')];
  assert.equal(pickCompany(rows)?.id, 'house');
});

test('an explicit choice beats the order', () => {
  const rows = [withLogo('house'), withLogo('other')];
  assert.equal(pickCompany(rows, 'other')?.id, 'other');
});

test('a choice naming a company that is gone falls back instead of blanking', () => {
  /* A setting pointing at a deleted company is a real mistake, but taking the
     logo off the front page is not the way to report it. The route logs. */
  const rows = [withLogo('house')];
  assert.equal(pickCompany(rows, 'deleted-company')?.id, 'house');
  assert.match(route, new RegExp(`\\[public-branding\\] \\$\\{${'PUBLIC_COMPANY_KEY'}\\}`));
});

test('the answer is the same every time, so the header does not flicker', () => {
  const rows = [withLogo('a'), withLogo('b'), withLogo('c')];
  const ids = new Set(Array.from({ length: 20 }, () => pickCompany(rows)?.id));
  assert.deepEqual([...ids], ['a']);
});

test('no companies at all is an empty answer, never a null', () => {
  assert.equal(pickCompany([]), null);
  assert.equal(pickCompany(null as any), null);
  const empty = emptyBranding();
  assert.equal(empty.logo, '');
  assert.equal(empty.primaryColor, DEFAULT_PRIMARY, 'the fallback is the brand colour');
});

/* ── what is served ──────────────────────────────────────────────────────── */

test('the logo falls through the same order the header always used', () => {
  const b = brandingFrom({
    id: 'c1', company_name: 'Black Phoenix Builds',
    logo_primary: '', logo_horizontal: 'https://x/h.png', logo_url: 'https://x/u.png',
    primary_color: '#ea580c',
  });
  assert.equal(b.logo, 'https://x/h.png', 'primary, then horizontal, then url');
  assert.equal(b.name, 'Black Phoenix Builds');
  assert.equal(b.primaryColor, '#ea580c');
});

test('missing colours fall back to the brand, not to empty', () => {
  const b = brandingFrom({ id: 'c', company_name: 'X' });
  assert.equal(b.primaryColor, '#ea580c');
  assert.equal(b.secondaryColor, '#0a0a0a');
});

test('nothing private is in the payload', () => {
  /*
   * The route is unauthenticated, so the shape is the security boundary. Every
   * field is a name, a public storage URL or a hex colour.
   */
  const b = brandingFrom({
    id: 'c', company_name: 'X', email: 'secret@x.com', phone: '555',
    address_line1: '1 Private Road', stripe_account_id: 'acct_1',
  });
  assert.deepEqual(Object.keys(b).sort(), [
    'companyId', 'logo', 'logoIcon', 'logoSquare', 'name', 'primaryColor', 'secondaryColor',
  ]);
  const serialised = JSON.stringify(b);
  for (const leak of ['secret@x.com', '555', 'Private Road', 'acct_1']) {
    assert.ok(!serialised.includes(leak), `${leak} is served to strangers`);
  }
});

test('the select names its columns rather than taking the row', () => {
  /* `select('*')` on a table that later grows a private column would publish
     it without anybody editing this file. */
  assert.ok(!/\.select\("\*"\)|\.select\('\*'\)/.test(route), 'the route selects everything');
  assert.match(route, /\.select\("id, company_name, logo_primary/);
});

/* ── it never fails ──────────────────────────────────────────────────────── */

test('a database that cannot be read still answers', () => {
  /* A header with no logo is a disappointment; a header that throws is a blank
     page. The catch returns success with the last good answer or the defaults. */
  const catchBlock = route.slice(route.indexOf('} catch (err: any) {'));
  assert.match(catchBlock, /success: true/);
  assert.match(catchBlock, /snapshot\?\.value \?\? emptyBranding\(\)/);
  /* Comments out first: the block's own prose explains why it must not throw,
     and a test that cannot tell prose from code gets weakened to shut it up. */
  const code = catchBlock.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  assert.ok(!/\bthrow\b/.test(code), 'the route rethrows at a stranger');
});

test('it is cached at the edge and in the isolate', () => {
  /* This is on the path of the first paint for every visitor. */
  assert.equal(CACHE_HEADER, 'public, max-age=300, stale-while-revalidate=3600');
  assert.match(route, /const SNAPSHOT_MS = 60_000;/);
  assert.match(route, /c\.header\("Cache-Control", CACHE_HEADER\)/);
});

test('the route is mounted, and the auth wall already lets /public/ through', () => {
  assert.match(index, /import publicBrandingRouter from "\.\/public-branding\.tsx";/);
  assert.match(index, /app\.route\("\/", publicBrandingRouter\);/);
  /* The prefix list's own comment anticipates exactly this. */
  assert.match(index, /'\/public\/',\s*\/\/ branding and published reels/);
});

/* ── the client actually asks ────────────────────────────────────────────── */

test('the site header reads the server, not the owner\'s browser', () => {
  assert.match(app, /import \{ loadPublicBranding, cachedBranding \} from '\.\/lib\/publicBranding';/);
  /* Both headers: the company selector and the navigation bar. */
  assert.equal([...app.matchAll(/loadPublicBranding\(\)/g)].length, 2);
});

test('the navigation header no longer sets the logo to null', () => {
  /*
   * It read `logos.logo_primary || logos.logo_horizontal || null` — so when the
   * key existed but held nothing, it replaced the bundled phoenix with
   * nothing at all.
   */
  assert.ok(!/setLogo\(logos\.logo_primary \|\| logos\.logo_horizontal \|\| null\)/.test(app),
    'the null-setting chain came back');
});

test('documents get the same logo as the site', () => {
  /* An invoice with no logo is the one a customer forwards to their bank. */
  assert.match(docHeader, /loadPublicBranding\(\)/);
  assert.ok(!/localStorage\.getItem\('company_logo_variants'\)/.test(docHeader));
});

test('one request serves every caller on the page', () => {
  /* Three components want this and they mount at different moments. */
  assert.match(client, /let inFlight: Promise<PublicBranding> \| null = null;/);
  assert.match(client, /if \(inFlight\) return inFlight;/);
});

test('localStorage is now a cache, which is the opposite of what it was', () => {
  /* A returning visitor paints instantly and the server overrides it. */
  assert.match(client, /const CACHE_KEY = 'public_branding_v1';/);
  assert.match(client, /export function cachedBranding/);
  assert.match(client, /localStorage\.setItem\(CACHE_KEY/);
});

test('the client never throws at a visitor', () => {
  const loader = client.slice(client.indexOf('export function loadPublicBranding'));
  assert.match(loader, /catch \(err\) \{/);
  assert.match(loader, /return cachedBranding\(\) \?\? DEFAULT_BRANDING;/);
  /* And a private-mode storage box that throws must not break the header. */
  assert.match(client, /catch \{ \/\* a full or disabled store must not break the header \*\/ \}/);
});
