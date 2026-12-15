/**
 * The kill switch is a protection only if NOTHING goes around it.
 *
 * Eric, 2026-12-07: "lets put a kill swich in to protect from ai also i dont
 * want my buisness to be leaked out of this app."
 *
 * One already existed — `aiKillSwitch.ts`, engaged and released from the AI
 * diagnostics screen, asserted inside `recordedAnthropic` and
 * `recordedOpenAIFetch` before any request leaves. What it did not have was
 * completeness: six model calls were made with a bare `fetch` and answered to
 * nobody.
 *
 * Four of them were in the rental portal, and what they send is the point:
 * property photographs, a full lease with the parties and the rent and the
 * deposit on it, an address. Stopping AI did not stop them, and because they
 * wrote no ledger row there was no way to see afterwards that they had run.
 * Both halves of what Eric asked for failed in the same place — he could not
 * stop it, and he could not see it.
 *
 * So this test is the guard rail rather than the fix: a model call that does
 * not go through the ledger wrapper fails here, by name, with the line.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = 'supabase/functions/server';

/**
 * A bare `fetch` to a provider, i.e. one not wrapped.
 *
 * Matched on the CALL rather than on the URL appearing somewhere, because the
 * provider's address is also written in comments and in the price table, and a
 * test that fails on a comment gets deleted rather than fixed.
 */
const BARE_CALL = /(?:await |=\s*)fetch\(\s*["']https:\/\/api\.(?:openai|anthropic)\.com/;

/** The newline, named so the literal survives every editor and script. */
const SPLIT = String.fromCharCode(10);

/**
 * How close an `assertAiAllowed` must be to count as guarding a call.
 *
 * A bare fetch to a provider is FINE when the route asserted the switch
 * itself — `phoenix-voice` and `phoenix-ears` do exactly that and are
 * properly stoppable and recorded, which is why they show 143 and 207 ledger
 * calls. The fault is a call with no assertion anywhere near it, which is
 * what the four rental-portal calls were.
 *
 * A line window rather than real scope analysis, and the limit is admitted:
 * it would miss an assertion 200 lines up in the same function and be fooled
 * by one in a different function 50 lines up. A smoke alarm, not a proof —
 * and it catches all six calls found on 2026-12-07, which is the bar.
 */
const GUARD_WINDOW = 120;

test('no model call goes around the kill switch', () => {
  const offenders: string[] = [];

  for (const file of readdirSync(DIR)) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    const src = readFileSync(`${DIR}/${file}`, 'utf8');

    const all = src.split(SPLIT);
    all.forEach((line, i) => {
      if (!BARE_CALL.test(line)) return;
      /* A bare call is FINE when the route asserted the switch itself. */
      const above = all.slice(Math.max(0, i - GUARD_WINDOW), i).join(SPLIT);
      if (above.includes('await assertAiAllowed')) return;
      offenders.push(`${file}:${i + 1}`);
    });
  }

  assert.deepEqual(
    offenders, [],
    'these call a model directly, so the kill switch cannot stop them and the '
    + 'ledger never sees what was sent — route them through recordedOpenAIFetch '
    + 'or recordedAnthropic instead:\n  ' + offenders.join('\n  '),
  );
});

/* The ordering check — that each wrapper asserts before it records or sends —
   already lives in aiKillSwitch.test.ts and is not repeated here. */

test('every agent writing to the ledger is declared', () => {
  /*
   * Otherwise the switch has nothing to list and Eric cannot stop by name what
   * he cannot see. This is the same drift that hid three live agents until
   * today; adding a new agent name without declaring it starts it again.
   */
  const registry = readFileSync(`${DIR}/agentRegistry.ts`, 'utf8');
  const declared = new Set(
    [...registry.matchAll(/agent: '([^']+)'/g)].map((m) => m[1]),
  );

  const used = new Set<string>();
  for (const file of readdirSync(DIR)) {
    if (file === 'agentRegistry.ts') continue;
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    const src = readFileSync(`${DIR}/${file}`, 'utf8');
    /*
     * ANCHORED ON THE PRECEDING BRACE OR COMMA.
     *
     * An unanchored `agent:` also matches the tail of `estate_agent:`, and the
     * first version of this test duly reported `realtor` — which is an OSM tag
     * mapping in exchangeOsm.ts, not an agent at all. A guard rail that cries
     * about a false name is one somebody switches off.
     */
    for (const m of src.matchAll(/[{,]\s*agent:\s*["']([a-z][a-z0-9-]{2,})["']/g)) used.add(m[1]);
  }

  const undeclared = [...used].filter((a) => !declared.has(a)).sort();
  /*
   * THE LIST IS EMPTY, AND 2026-12-15 IS WHEN IT GOT THERE.
   *
   * It carried twelve names: advertising, bid-intake, content-studio,
   * creative-studio, house-capture, marketplace, page-pilot, plan-catalog,
   * project-vision, property-inspections, seo-engine and store-ai-pricing.
   * All twelve were always STOPPABLE — each goes through `recordedAnthropic`
   * or `recordedOpenAIFetch`, which assert the kill switch before the request
   * leaves — but they wrote ledger rows under names `agentRegistry.ts` did not
   * declare, so the registry under-reported, asking Phoenix what agents exist
   * missed them, and none could be stopped by name.
   *
   * Each one's route was read off its router mount and declared. The reason
   * that took a separate change is worth keeping: a WRONG route is worse than
   * a missing one, because `delegable` resolves the route from the registry
   * and never from the model, so a wrong entry sends Phoenix into a 404 and
   * the failure reads as the agent being broken.
   *
   * It stays empty. A new agent writing rows under an undeclared name fails
   * this test the moment it is written, which is the whole point of the gate.
   */
  const KNOWN_UNDECLARED: string[] = [];

  const unexpected = undeclared.filter((a) => !KNOWN_UNDECLARED.includes(a));
  assert.deepEqual(
    unexpected, [],
    'a NEW agent writes ledger rows under a name agentRegistry.ts does not '
    + 'declare, so it is invisible to the registry and to Phoenix: '
    + unexpected.join(', '),
  );

  /* And the debt must not be quietly paid off in the list without being paid
     off in the registry: a name here that IS declared is stale bookkeeping. */
  const staleEntries = KNOWN_UNDECLARED.filter((a) => declared.has(a));
  assert.deepEqual(
    staleEntries, [],
    'declared now, so remove from KNOWN_UNDECLARED: ' + staleEntries.join(', '),
  );
});
