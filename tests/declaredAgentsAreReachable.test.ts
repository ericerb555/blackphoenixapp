/**
 * A DECLARED AGENT NEEDS A SCREEN SOMEBODY CAN GET TO.
 *
 * Eric, 2026-12-15, after the twelve undeclared agents were declared and every
 * one of them turned out to have never run: *"how do we get them running?"*
 *
 * The answer was not keys and not wiring. Both API keys were proven working
 * that same day, and every one of the twelve had a screen that called it. But
 * three of those screens — `/ai-seo-engine`, `/product-page-pilot` and
 * `/product-catalog` — were on no dashboard tab and inside no hub. The only way
 * to reach them was to type the URL, which is why `seo-engine`, `page-pilot`
 * and `store-ai-pricing` had never written a ledger row.
 *
 * That is the expensive failure mode this repository keeps paying for:
 * unreachable looks exactly like absent, and on 2026-12-02 a second SEO engine
 * was nearly built beside the first for precisely that reason.
 *
 * So the rule is pinned: a route that exists and is reachable from nowhere is
 * the same as no route. These three are the ones that were found; the test is
 * written so a fourth is a one-line addition rather than a rediscovery.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const routes = read('src/app/routes.tsx');
const dashboard = read('src/app/pages/UnifiedDashboard.tsx');

/** Screens that carry an agent nobody could otherwise reach. */
const MUST_BE_FINDABLE = [
  { route: 'ai-seo-engine', agent: 'seo-engine' },
  { route: 'product-page-pilot', agent: 'page-pilot' },
  { route: 'product-catalog', agent: 'store-ai-pricing' },
];

test('each of them is a real route', () => {
  /* A dashboard tile pointing at a route that does not exist is worse than no
     tile: it reads as a broken feature rather than a missing one. */
  for (const { route } of MUST_BE_FINDABLE) {
    assert.match(routes, new RegExp(`"${route}":`), `${route} is not a route`);
  }
});

test('each of them is on the command centre', () => {
  for (const { route, agent } of MUST_BE_FINDABLE) {
    assert.match(
      dashboard,
      new RegExp(`path: '/${route}'`),
      `/${route} is reachable only by typing the URL, so ${agent} will never run`,
    );
  }
});

test('the tiles carry a description, because search reads it', () => {
  /* The command centre's search matches label, description, route and tab —
     see `lib/moduleSearch`. A tile with no description is findable by fewer
     words than the person is likely to type. */
  for (const { route } of MUST_BE_FINDABLE) {
    const at = dashboard.indexOf(`path: '/${route}'`);
    const line = dashboard.slice(dashboard.lastIndexOf('{', at), dashboard.indexOf('\n', at));
    assert.match(line, /description: '[^']{10,}'/, `${route} has no useful description`);
  }
});
