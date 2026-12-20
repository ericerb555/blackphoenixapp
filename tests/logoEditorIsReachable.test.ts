/**
 * ONE EDITOR FOR THE LOGO, AND IT IS THE ONE THAT IS REACHABLE.
 *
 * `AUDIT.md` listed `CompanyBrandingCenter` as a placeholder: "imported and
 * rendered nowhere". It was. The obvious fix is to mount it, and that is the
 * wrong fix, which is the whole reason this file exists.
 *
 * WHAT THE CHAIN ACTUALLY IS
 *
 * Four screens read `company_logo_variants` out of browser storage to decide
 * which logo to show — `App.tsx` twice, `CompanyHeader.tsx`,
 * `SubcontractorPortal.tsx`. `SimpleCompanyManager`, which IS mounted on the
 * Companies tab, writes that key in three places, one of them on every load
 * from the companies table. `MultiLogoManager`, reachable only through
 * `CompanyBrandingCenter`, writes the same key from a different server store
 * (the branding profile).
 *
 * So mounting the second editor would not have fixed anything. It would have
 * produced two screens writing one value, where reopening the Companies tab
 * silently overwrote whatever the other one had just saved — a bug far harder
 * to see than an unused import.
 *
 * This was caught by an earlier version of this file failing, which is the
 * system working: the first assertion written here claimed MultiLogoManager was
 * the only writer, and it is not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const dashboard = read('src/app/pages/OwnersDashboard.tsx');
const simple = read('src/app/components/SimpleCompanyManager.tsx');
const app = read('src/app/App.tsx');

const KEY = 'company_logo_variants';
const writes = (source: string) => new RegExp(`setItem\\('${KEY}'`).test(source);

/* ── the editor that is reachable ────────────────────────────────────────── */

test('the editor people can open is the one that writes the key', () => {
  assert.match(dashboard, /<SimpleCompanyManager \/>/, 'the live editor is not mounted');
  assert.ok(writes(simple), 'the live editor no longer writes the logo key');
});

test('it is mounted inside a tab that renders, not after an early return', () => {
  /*
   * Being in the file is not being on the screen: on 2026-12-01 two features
   * turned out never to have rendered because they sat after
   * `if (!classicLayout) return`. Checked by the tab that encloses it rather
   * than by counting returns — this file has several inside callbacks.
   */
  const at = dashboard.indexOf('<SimpleCompanyManager />');
  assert.ok(at > 0, 'not mounted at all');
  const before = dashboard.slice(0, at);
  assert.match(before.slice(before.lastIndexOf('{activeTab ===')), /activeTab === 'companies'/);

  /*
   * The trap is a return in the COMPONENT BODY, at two spaces of indent,
   * before the JSX one. Guards inside `useEffect` callbacks are indented
   * further and are not it — an earlier version of this assertion caught
   * three of those and called them early returns.
   */
  const jsxReturn = before.search(/^ {2}return \(/m);
  assert.ok(jsxReturn > 0, 'the component\'s own return could not be found');
  const body = before.slice(0, jsxReturn);
  assert.ok(!/^ {2}if \([^)]*\) return[ ;]/m.test(body),
    'the component body returns early before the JSX — the mount may never render');
});

/* ── and the one that is not ─────────────────────────────────────────────── */

test('the dead duplicate stays unmounted, and unimported', () => {
  /*
   * Deliberate, and the note next to it says why — so that the next session to
   * notice the gap finds the reasoning instead of repeating the work.
   */
  assert.ok(!/<CompanyBrandingCenter/.test(dashboard), 'the duplicate editor was mounted');
  assert.ok(!/^import CompanyBrandingCenter/m.test(dashboard), 'the unused import came back');
  assert.match(dashboard, /WAS IMPORTED HERE AND NEVER RENDERED/);
  assert.match(dashboard, /found-not-fixed/);
});

test('two writers for one value is recorded as the reason, not discovered again', () => {
  const manager = read('src/app/components/MultiLogoManager.tsx');
  /* Both really do write it. If either stops, this file is wrong and should be
     re-read rather than relaxed. */
  assert.ok(writes(manager), 'MultiLogoManager no longer writes the key — re-check the note');
  assert.ok(writes(simple), 'SimpleCompanyManager no longer writes the key — re-check the note');
});

/* ── why it matters at all ───────────────────────────────────────────────── */

test('the header reads that key first', () => {
  /* If this read moves to the server, repoint this test rather than deleting
     it: the invariant is that whatever is displayed has exactly one editor. */
  assert.match(app, new RegExp(`localStorage\\.getItem\\('${KEY}'\\)`));
  assert.match(app, /foundLogo = logos\.logo_primary/);
});

test('the browser-storage problem is written down', () => {
  /*
   * The logo lives in localStorage, so it is per-browser: a customer opening
   * the site sees no logo at all, and so does Eric on a second device. That is
   * a bigger question than this fix and belongs to him, so it is recorded
   * rather than quietly changed.
   */
  const found = read('tasks/found-not-fixed.md');
  assert.match(found, new RegExp(KEY));
  assert.match(found, /browser storage|localStorage/);
});
