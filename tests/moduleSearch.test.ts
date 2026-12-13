/**
 * SEARCHING THE COMMAND CENTRE FINDS WHAT IS IN THE COMMAND CENTRE.
 *
 * Eric, 2026-12-13: *"when i try and serch hr in the unified dash it dosent
 * find anything?"*.
 *
 * Nothing was missing. The search filtered the OPEN TAB's modules, so "hr"
 * typed from Operations was compared against Operations and nothing else, and
 * the screen said "No modules found" about three modules sitting under People.
 * That reads exactly like a feature that was never built — which, in this
 * repository, is the mistake that gets a second one written.
 *
 * The real module list is the one in `UnifiedDashboard.tsx`; these tests use a
 * small stand-in for the rule, and the last test holds the real screens to it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { searchModules } from '../src/app/lib/moduleSearch.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

/* The shape of the real thing, trimmed to what the rule reads. */
const CATEGORIES = [
  {
    label: 'Operations',
    modules: [
      { label: 'Job Tracking Hub', path: '/job-tracking-hub', tab: 'active-jobs', description: 'Track active jobs' },
      { label: 'Master Schedule', path: '/master-scheduling', description: 'Company-wide calendar' },
    ],
  },
  {
    label: 'People',
    modules: [
      { label: 'Employee Directory', path: '/hr-employee-hub', tab: 'directory', description: 'Team roster' },
      { label: 'HR Dashboard', path: '/hr-employee-hub', tab: 'hr-dashboard', description: 'HR overview' },
      { label: 'Payroll', path: '/hr-employee-hub', tab: 'payroll', description: 'Payroll processing' },
      { label: 'Customer Directory', path: '/customer-management-hub', tab: 'directory', description: 'Customer database' },
    ],
  },
  {
    label: 'Marketing',
    modules: [
      { label: 'SEO Engine', path: '/seo-engine', description: 'Keyword discovery and article writing' },
    ],
  },
];

test('"hr" finds HR, from whichever tab it is typed on', () => {
  const hits = searchModules(CATEGORIES, 'hr');
  const labels = hits.map((h) => h.label);
  assert.ok(labels.includes('HR Dashboard'), 'the HR dashboard is the thing he searched for');
  /* The other two reached through `/hr-employee-hub` come too — he is looking
     for where HR lives, not for one card. */
  assert.ok(labels.includes('Employee Directory'));
  assert.ok(labels.includes('Payroll'));
  /* And nothing from the tab that happens to be open. */
  assert.ok(!labels.includes('Job Tracking Hub'));
});

test('a hit says which tab it is on', () => {
  const hits = searchModules(CATEGORIES, 'hr dashboard');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].label, 'HR Dashboard');
  assert.equal(hits[0].foundIn, 'People');
});

test('an abbreviation in the route is found, not just words in the label', () => {
  /* "hr" appears in no label or description of the directory card — only in
     its route. The same is true of seo, crm and cad. */
  assert.ok(searchModules(CATEGORIES, 'employee hub').some((h) => h.label === 'Employee Directory'));
  assert.ok(searchModules(CATEGORIES, 'seo').some((h) => h.label === 'SEO Engine'));
});

test('every word has to match, so a second word narrows', () => {
  const broad = searchModules(CATEGORIES, 'directory');
  const narrow = searchModules(CATEGORIES, 'directory customer');
  assert.equal(broad.length, 2, 'two directories');
  assert.deepEqual(narrow.map((h) => h.label), ['Customer Directory']);
  /* Order of the words does not matter. */
  assert.deepEqual(searchModules(CATEGORIES, 'customer directory').map((h) => h.label), ['Customer Directory']);
});

test('case and stray spaces do not matter', () => {
  assert.equal(searchModules(CATEGORIES, '  PAYROLL  ').length, 1);
  assert.equal(searchModules(CATEGORIES, 'Hr DaShBoArD')[0]?.label, 'HR Dashboard');
});

test('the tab name itself is searchable', () => {
  /* Typing the name of the section finds what is in it. */
  const hits = searchModules(CATEGORIES, 'marketing');
  assert.deepEqual(hits.map((h) => h.label), ['SEO Engine']);
});

test('an empty query is not a search', () => {
  /* The caller shows the open tab in that case; returning everything here
     would put all eleven tabs on screen the moment the box was cleared. */
  assert.deepEqual(searchModules(CATEGORIES, ''), []);
  assert.deepEqual(searchModules(CATEGORIES, '   '), []);
  assert.deepEqual(searchModules(CATEGORIES, null as any), []);
});

test('nothing matching is an empty list, not a throw', () => {
  assert.deepEqual(searchModules(CATEGORIES, 'submarine'), []);
  assert.deepEqual(searchModules([], 'hr'), []);
  assert.deepEqual(searchModules(null as any, 'hr'), []);
  assert.deepEqual(searchModules([{ label: 'Broken', modules: null as any }], 'hr'), []);
});

test('both command centres search every tab through this one rule', () => {
  for (const file of ['src/app/pages/UnifiedDashboard.tsx', 'src/app/pages/UnifiedDashboardMobile.tsx']) {
    const src = read(file);
    assert.match(src, /searchModules\(tabCategories, searchQuery\)/, `${file} is not searching every tab`);
    /* The copy each of them used to carry, which looked only at the open tab. */
    assert.ok(
      !/const getFilteredModules = \(modules: ModuleCard\[\]\)/.test(src),
      `${file} kept its own one-tab filter`,
    );
    assert.match(src, /foundIn/, `${file} does not say which tab a result is on`);
  }
  /* And on the desktop, a search has to draw results even on a tab that
     normally shows a panel instead of cards — otherwise searching from
     Automation still finds nothing. */
  const desktop = read('src/app/pages/UnifiedDashboard.tsx');
  assert.match(desktop, /\(!isPanelTab \|\| searchQuery\) \?/);
});
