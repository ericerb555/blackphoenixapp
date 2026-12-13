/**
 * THE REST OF THE TWENTY-FIVE: pages that threw rather than degraded.
 *
 * `tasks/found-not-fixed.md`, 2026-12-07 — the money three are in
 * `tests/moneyPagesDegrade`; this is the remaining twenty-two, which are
 * fourteen components behind twenty-two routes.
 *
 * EVERY ONE WAS THE SAME MISTAKE, which is why they are pinned together: the
 * page trusted that a payload carries a field, and read straight through it —
 * `.map`, `.filter`, `.join`, `.length`, `.replace`, `.toFixed`,
 * `.toLocaleString` — so one missing field took the whole screen down instead
 * of showing an empty state. A real API does return the unexpected: an error
 * object, a half-written record, a renamed field, a list that came back as an
 * object.
 *
 * The throws came in LAYERS. Guarding the first read on a page just revealed
 * the second, which is why the fix for a list is at the door the rows come
 * through wherever there was one, and why this file pins the exact expressions
 * rather than a count.
 *
 * Reproduce with the sweep that found them — it installs a fetch fixture that
 * answers every API GET with one generic body:
 *
 *   npm run smoke -- --mobile --only crm,work-board,marketplace-admin,...
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

/* ── a list that came back as an object is an empty list ─────────────────── */

test('a payload that is not an array is not handed to .map', () => {
  /* `x || []` passes an object straight through — `companies.map is not a
     function` was the symptom on three separate pages. */
  const cases: Array<[string, RegExp]> = [
    ['src/app/pages/CheckMyCompanies.tsx', /setCompanies\(Array\.isArray\(companiesData\) \? companiesData : \[\]\)/],
    ['src/app/pages/CodeTracker.tsx', /setBusinessProfiles\(Array\.isArray\(data\) \? data : \[\]\)/],
    ['src/app/components/portals/SubcontractorPortal.tsx', /setSubmittedBids\(Array\.isArray\(bidRes\.data\) \? bidRes\.data : \[\]\)/],
    ['src/app/pages/LeadCRM.tsx', /setLeads\(Array\.isArray\(lj\.leads\) \? lj\.leads : \[\]\)/],
  ];
  for (const [file, pattern] of cases) assert.match(read(file), pattern, file);
});

test('the old `|| []` that let an object through is gone', () => {
  assert.ok(!/setCompanies\(companiesData \|\| \[\]\)/.test(read('src/app/pages/CheckMyCompanies.tsx')));
  assert.ok(!/setBusinessProfiles\(data \|\| \[\]\)/.test(read('src/app/pages/CodeTracker.tsx')));
  assert.ok(!/setSubmittedBids\(bidRes\.data \|\| \[\]\)/.test(read('src/app/components/portals/SubcontractorPortal.tsx')));
});

/* ── a record whose type this screen does not model ──────────────────────── */

test('an unknown contact type still renders a contact', () => {
  const crm = read('src/app/pages/UnifiedCRMHub.tsx');
  /* `{ ... }[contact.type].color` — both copies of the lookup. */
  assert.equal((crm.match(/\}\[contact\.type\] \?\? \{ color: 'gray', icon: Users \}/g) || []).length, 2);
  assert.ok(!/\{contact\.type\.replace\(/.test(crm), 'a contact with no type throws on .replace again');
});

test('an unknown product category still renders a product', () => {
  const admin = read('src/app/pages/MarketplaceAdmin.tsx');
  assert.match(admin, /const categoryMeta = \(category: unknown\) =>/);
  assert.ok(!/CATEGORY_META\[cat\]\.icon/.test(admin), 'the unguarded icon lookup is back');
  assert.ok(!/const meta = CATEGORY_META\[p\.category\];/.test(admin), 'the unguarded meta lookup is back');
  /* And the lists on the edit form, which threw `reading 'join'`. */
  assert.match(admin, /\(product\.features \?\? \[\]\)\.join/);
  assert.match(admin, /\(product\.audience \?\? \[\]\)\.join/);
  assert.match(admin, /\(product\.fileTypes \?\? \[\]\)\.join/);
});

/* ── the work board ──────────────────────────────────────────────────────── */

test('a board row that cannot say which job it is, is dropped', () => {
  const board = read('src/app/pages/WorkBoard.tsx');
  /* Every reader starts `row.job.` — `jobs.filter(r => r.job.active)` first. */
  assert.match(board, /\.filter\(\(r: any\) => r && typeof r\.job === 'object' && r\.job\)/);
  assert.ok(!/setJobs\(Array\.isArray\(json\.jobs\) \? json\.jobs : \[\]\);/.test(board));
  /* And a person with no trades listed is still a person. */
  assert.match(board, /\(p\.trades \?\? \[\]\)\.slice\(0, 3\)/);
});

/* ── figures that are printed as money ───────────────────────────────────── */

test('an amount that is not a number still prints', () => {
  /* `.toFixed` and `.toLocaleString` throw on undefined, and every one of
     these is a figure somebody reads off a dashboard. */
  const affiliate = read('src/app/pages/AffiliateProgram.tsx');
  assert.match(affiliate, /function asStats\(raw: any\): AffiliateStats \| null \{/);
  assert.match(affiliate, /pendingCredit: Number\(raw\.pendingCredit\) \|\| 0,/);
  assert.ok(!/setStats\(data\.stats\)/.test(affiliate), 'the raw payload is back in state');

  const recon = read('src/app/pages/FinancialReconciliation.tsx');
  assert.match(recon, /reconciliationRate: Number\(raw\.reconciliationRate\) \|\| 0,/);
  assert.ok(!/setStats\(data\.stats \|\| null\)/.test(recon));

  const supplier = read('src/app/pages/SupplierManagementHub.tsx');
  assert.ok(!/supplier\.totalSpend\.toLocaleString/.test(supplier));
  assert.ok(!/po\.total\.toLocaleString/.test(supplier));

  const waste = read('src/app/pages/WasteDisposalTracking.tsx');
  assert.ok(!/entry\.cost\.toFixed/.test(waste));
  assert.ok(!/entry\.status\.replace/.test(waste), 'a status with no value throws on .replace again');
});

/* ── lists read for their length, and one object rendered as a child ─────── */

test('a missing list is an empty one, on every screen that counts it', () => {
  const video = read('src/app/pages/VideoStudio.tsx');
  assert.ok(!/script\?\.scenes\.filter/.test(video), 'the optional chain stops at `script`, not `scenes`');
  assert.ok(!/\{p\.scenes\.length\}/.test(video));

  const autopilot = read('src/app/pages/AutopilotCampaigns.tsx');
  assert.match(autopilot, /\(c\.channels \?\? \[\]\)\.map/);
  assert.match(autopilot, /\(selected\.items \?\? \[\]\)\.map/);
  assert.ok(!/c\.goal\.slice\(/.test(autopilot));

  const towns = read('src/app/pages/ExchangeTowns.tsx');
  assert.match(towns, /!health\.findings\?\.length/);
  /* "Objects are not valid as a React child (found: object with keys
     {total, revenue})" — a count field that came back as an object. */
  assert.match(towns, /\{count\(health\.towns\)\} town\(s\),/);
});

/* ── what the fixture actually hands them ────────────────────────────────── */

test('a figure that came back as an object does not take a page down', () => {
  /* `scripts/smokeFixtures.ts` answers every GET with a body carrying
     `summary: { total, revenue }`, which is exactly the shape a renamed or
     re-scoped server field has in real life. `x || 'fallback'` passes an
     object straight through to React, which refuses to render it. */
  const towns = read('src/app/pages/ExchangeTowns.tsx');
  assert.match(towns, /const count = \(v: unknown\) =>/);
  assert.match(towns, /typeof clock\.summary === 'string' && clock\.summary/);
  assert.ok(
    !/\{clock\.summary \|\| 'The clock has not run yet\.'\}/.test(towns),
    "`|| 'fallback'` is back, and it lets an object through to React",
  );
  assert.ok(!/\{count\(health\.towns\)\} town\(s\),[\s\S]{0,40}\{health\.listings\}/.test(towns));
});

test('a crew row survives a person with nothing booked', () => {
  const board = read('src/app/pages/WorkBoard.tsx');
  assert.match(board, /booked: Array\.isArray\(p\?\.booked\) \? p\.booked : \[\],/);
  assert.match(board, /trades: Array\.isArray\(p\?\.trades\) \? p\.trades : \[\],/);
  assert.match(board, /appointments: Array\.isArray\(r\.appointments\) \? r\.appointments : \[\]/);
});

test('a contact with no tags is still a contact', () => {
  const crm = read('src/app/pages/UnifiedCRMHub.tsx');
  assert.match(crm, /tags: Array\.isArray\(c\?\.tags\) \? c\.tags : \[\],/);
  assert.match(crm, /name: String\(c\?\.name \|\| 'Unnamed'\),/);
  assert.ok(!/setContacts\(finalContacts\);/.test(crm), 'the unshaped list is back in state');
});
