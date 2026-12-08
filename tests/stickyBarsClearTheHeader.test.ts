/**
 * A sticky bar must stop short of the app's fixed header, by the header's REAL
 * height.
 *
 * This has been reported from an iPhone twice and fixed once. `OwnersDashboard`
 * carries the reasoning beside its own fix — "`top: var(--app-header-h)`, not
 * `top-0` … That is the overlap reported from an iPhone" — and nine other bars
 * were still pinned with a hardcoded Tailwind `top-16`.
 *
 * WHY THE HARDCODED NUMBER IS WRONG WHILE LOOKING RIGHT
 *
 * `top-16` is exactly 4rem. The header is
 * `calc(4rem + env(safe-area-inset-top))`. They agree on a laptop and on a
 * phone with no notch, so every desktop browser and every screenshot says it
 * is fine. On a notched iPhone the inset is around 47px: the header grows, a
 * bar pinned at 4rem does not, and the bar ends up underneath it.
 *
 * It is the same mismatch App.tsx records against the spacer reserving the
 * header's room — "the two expressions have to stay in step" — which is why
 * this is asserted rather than left to review.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { UNDER_APP_HEADER } from '../src/app/lib/underAppHeader.ts';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx$/.test(entry)) out.push(path);
  }
  return out;
}

const files = walk('src/app');

test('THE OFFSET READS THE HEADER HEIGHT, not a copy of the number', () => {
  assert.equal(
    UNDER_APP_HEADER.top, 'var(--app-header-h, 4rem)',
    'the fallback keeps a context without the variable behaving as top-16 did',
  );
  /* The variable has to exist, and has to carry the inset. */
  const css = readFileSync('src/styles/globals.css', 'utf8');
  assert.match(
    css, /--app-header-h:\s*calc\(4rem \+ env\(safe-area-inset-top\)\)/,
    'the header height must still include the safe-area inset, or none of this matters',
  );
});

test('NO STICKY BAR IS PINNED AT A HARDCODED top-16', () => {
  /*
   * The whole bug in one class. `sticky top-16` is the shape that passes every
   * desktop check and slides under the header on Eric's phone.
   */
  const offenders = files.filter((f) => /sticky top-16|top-16 sticky/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(
    offenders, [],
    'these pin a sticky bar at 4rem instead of the header height — use UNDER_APP_HEADER',
  );
});

test('every bar that was pinned at top-16 now reads the shared offset', () => {
  /*
   * Named, so that "fixing" one by deleting the sticky behaviour instead of
   * the offset shows up as a failure rather than as a passing test.
   */
  const expected = [
    'src/app/components/portals/AdminPortalView.tsx',
    'src/app/components/portals/AdvertiserPortalView.tsx',
    'src/app/components/portals/CondoAssociationPortalView.tsx',
    'src/app/components/portals/EmployeePortalView.tsx',
    'src/app/components/portals/InvestorPortalView.tsx',
    'src/app/components/portals/SubcontractorPortal.tsx',
    'src/app/components/portals/VendorPortalView.tsx',
    'src/app/pages/MaterialsCenter.tsx',
    'src/app/pages/PortalCreation.tsx',
  ];
  for (const file of expected) {
    const src = readFileSync(file, 'utf8');
    assert.match(src, /UNDER_APP_HEADER/, `${file} no longer clears the header`);
    assert.match(
      src, /from '(\.\.\/)+lib\/underAppHeader'/,
      `${file} must import the shared offset rather than restate it`,
    );
  }
});

test('the investor portal keeps its OWN top-0 bar at top-0', () => {
  /*
   * A panel header inside a scrolling column, not under the app header. A
   * sweep that rewrites every `sticky` in a file catches this one by accident
   * and pushes it down by the height of a header that is not above it — which
   * is exactly what happened while making this change.
   */
  const src = readFileSync('src/app/components/portals/InvestorPortalView.tsx', 'utf8');
  assert.match(src, /className="sticky top-0 bg-\[#1A1A1A\]/, 'the inner panel header must stay at top-0');
});
