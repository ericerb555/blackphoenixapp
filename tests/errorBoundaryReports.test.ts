/**
 * A WHITE SCREEN HAS TO LEAVE A TRACE.
 *
 * Eric, 2026-12-20, on a quote that would not open: *"when i click view quote
 * it says something went wrong"*. `app_error_log` had nothing to read, and
 * that was not bad luck — it was structural.
 *
 * `installErrorReporting()` hooks `window.onerror` and `unhandledrejection`,
 * which between them catch almost everything. They do NOT catch a component
 * that throws while rendering: React catches that itself and hands it to
 * `componentDidCatch`, so it reaches neither hook. Until this change the
 * boundary's only output was a `console.error` — so every white screen a
 * customer ever hit was invisible to anybody not sitting at that keyboard with
 * the devtools already open.
 *
 * That is the same shape as the bugs this repository keeps paying for: the
 * screen renders something plausible, nothing fails loudly, and nobody finds
 * out. These tests hold the reporting in place.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const boundary = read('src/app/components/ErrorBoundary.tsx');
const reporter = read('src/app/lib/errorReport.ts');
const server = read('supabase/functions/server/app-errors.tsx');

const didCatch = boundary.slice(boundary.indexOf('componentDidCatch'), boundary.indexOf('  render()'));

/* ── it reports at all ───────────────────────────────────────────────────── */

test('a render crash is reported to the server, not just to the console', () => {
  assert.match(boundary, /import \{ reportAppError \} from '\.\.\/lib\/errorReport';/);
  assert.match(didCatch, /reportAppError\(\{/);
});

test('it is reported as a kind the table already allows', () => {
  /* `app_error_log` carries a CHECK constraint, so an invented kind would be
     rejected by the database and the report would vanish exactly as before. */
  assert.match(didCatch, /kind: 'unhandled'/);
  assert.match(reporter, /export type ErrorKind = 'fetch' \| 'unhandled' \| 'rejection';/);
  assert.match(server, /const KINDS = new Set\(\['fetch', 'unhandled', 'rejection', 'route', 'security'\]\)/);
});

test('it carries where it happened and which element threw', () => {
  /*
   * One boundary wraps every page, so without the route a report says only
   * "something, somewhere". The component stack is the half that names the
   * element — a message like "x is not a function" on its own almost never
   * does.
   */
  assert.match(didCatch, /window\.location\.pathname/);
  assert.match(didCatch, /errorInfo\?\.componentStack/);
  assert.match(didCatch, /error\?\.stack/);
});

/* ── and does not drown the real ones ────────────────────────────────────── */

test('a stale chunk after a deploy is NOT reported', () => {
  /*
   * Every tab open across a deploy hits this, and one row per tab would bury
   * the faults worth reading. It returns before the report — checked by
   * position, because "there is an isStaleChunk branch" is not the same as
   * "it leaves before reporting".
   */
  const staleAt = didCatch.indexOf('isStaleChunk(error)');
  const reportAt = didCatch.indexOf('reportAppError({');
  assert.ok(staleAt > 0 && reportAt > staleAt, 'the stale-chunk branch is after the report');
  assert.match(didCatch, /this\.setState\(\{ stale: true \}\)/);
});

test('a network failure is NOT reported, because fetch reporting already covers it', () => {
  const suppressAt = didCatch.indexOf("errorMessage.includes('Failed to fetch')");
  const reportAt = didCatch.indexOf('reportAppError({');
  assert.ok(suppressAt > 0 && reportAt > suppressAt);
  /* It returns rather than falling through. */
  const branch = didCatch.slice(suppressAt, reportAt);
  assert.match(branch, /^\s*return;/m);
});

test('a Suspense promise is still re-thrown rather than reported as a crash', () => {
  const throwAt = didCatch.indexOf('throw error;');
  const reportAt = didCatch.indexOf('reportAppError({');
  assert.ok(throwAt > 0 && throwAt < reportAt, 'the Suspense re-throw moved after the report');
});

/* ── and cannot make things worse ────────────────────────────────────────── */

test('a reporter that throws does not replace the error screen', () => {
  /* Inside an error boundary, a second exception turns a readable failure
     into an unreadable one. */
  const reportBlock = didCatch.slice(didCatch.indexOf('try {'));
  assert.match(reportBlock, /catch \(reportingFailed\)/);
  assert.match(reportBlock, /console\.error\('\[ErrorBoundary\] could not report/);
});

test('the error screen still renders after reporting', () => {
  /* The report must not be able to skip the setState that shows the fallback. */
  const afterReport = didCatch.slice(didCatch.indexOf('reportAppError({'));
  assert.match(afterReport, /this\.setState\(\{\s*\n\s*error,\s*\n\s*errorInfo,/);
});

test('reporting is capped, so a render loop cannot bill us', () => {
  /* A component that throws on every render would otherwise post forever. */
  assert.match(reporter, /const MAX_PER_PAGE = 20;/);
  assert.match(reporter, /const SAME_AGAIN_MS = 60_000;/);
});
