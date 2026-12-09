/**
 * An instant construction price, and the promise attached to it.
 *
 * Eric, 2026-12-08: *"make sure its it states that we will need to make a site
 * visit and approve the instant price is acurate to the full extent and scope
 * of the job"*, and then *"give a price but suggest a visit for a propper
 * estimate, 3 a day, 30 day expire but estimates will need approval by us"*.
 *
 * The properties that must not quietly change: the price is NEVER firm — the
 * flag, the reason and the status all say so and none of them is inferred from
 * a model's confidence; a customer-facing line can never have a quantity
 * divided out of it; and nothing is approved until somebody here says it is.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SITE_VISIT_TERMS, SITE_VISIT_REASON, CONSTRUCTION_DAILY_LIMIT, ESTIMATE_VALID_DAYS,
  constructionDayKey, validUntilFrom, phaseLinesFrom, constructionEstimateFrom,
  officeApproved, estimateExpired,
} from '../supabase/functions/server/constructionEstimate.ts';

const NOW = '2026-12-08T12:00:00.000Z';

const result = {
  totalCost: 24680.5,
  materialsSubtotal: 9000,
  laborSubtotal: 12000,
  confidence: 'medium',
  processSteps: [
    { step: 'Set-up and protection' },
    { step: 'Demolition' },
    { step: 'Framing' },
    { step: 'Clean-up and hand-over' },
  ],
  materials: [
    { phase: 'Framing', totalCost: 6000, quantity: 240, unitCost: 25 },
    { phase: 'Demolition', totalCost: 3000, quantity: 1, unitCost: 3000 },
  ],
  labor: [
    { phase: 'Framing', totalCost: 7000, hours: 80, rate: 87.5 },
    { phase: 'Demolition', totalCost: 4000, hours: 40, rate: 100 },
    { phase: 'Set-up and protection', totalCost: 1000, hours: 10, rate: 100 },
  ],
};

const ctx = {
  id: 'est_1',
  now: NOW,
  customerEmail: 'Someone@Example.com',
  description: 'Two storey addition off the back, 24 by 16',
  serviceType: 'Addition',
  address: '12 Elm St',
  acknowledgedAt: NOW,
  usedAI: true,
};

/* ── the promise ─────────────────────────────────────────────────────────── */

test('the price is never firm, and says so in three places', () => {
  const e = constructionEstimateFrom(result, ctx);
  assert.equal(e.needsSiteVisit, true);
  assert.equal(e.status, 'needs-visit');
  assert.equal(e.siteVisitReasons[0], SITE_VISIT_REASON);
  assert.equal(e.terms, SITE_VISIT_TERMS);
});

test('the terms name the site visit, the full scope, and our approval', () => {
  /* The exact words can be edited; these three claims cannot quietly leave. */
  assert.match(SITE_VISIT_TERMS, /visit the site/i);
  assert.match(SITE_VISIT_TERMS, /full\s+extent and scope/i);
  assert.match(SITE_VISIT_TERMS, /not approved until/i);
});

test('the model cannot talk us out of the site visit', () => {
  /* High confidence, and no reasons of its own. */
  const e = constructionEstimateFrom({ ...result, confidence: 'high', siteVisitReasons: [] }, ctx);
  assert.equal(e.needsSiteVisit, true);
  assert.deepEqual(e.siteVisitReasons, [SITE_VISIT_REASON]);
});

test("the model's own reasons sit under ours, without repeating it", () => {
  const e = constructionEstimateFrom(
    { ...result, siteVisitReasons: ['suspected asbestos in the ceiling', SITE_VISIT_REASON] },
    ctx,
  );
  assert.deepEqual(e.siteVisitReasons, [SITE_VISIT_REASON, 'suspected asbestos in the ceiling']);
});

test('nothing is approved until somebody here approves it', () => {
  const e = constructionEstimateFrom(result, ctx);
  assert.equal(e.officeApproval.status, 'pending');
  assert.equal(officeApproved(e), false);
  assert.equal(officeApproved({ ...e, officeApproval: { status: 'approved' } }), true);
  /* Nothing else counts as approval — not the status, not the acknowledgement. */
  assert.equal(officeApproved({ status: 'confirmed', scopeAcknowledgedAt: NOW }), false);
});

/* ── the figure ──────────────────────────────────────────────────────────── */

test('one price, not an invented band', () => {
  const e = constructionEstimateFrom(result, ctx);
  assert.deepEqual(e.cost, { low: 24680.5, likely: 24680.5, high: 24680.5 });
});

test('the total is the estimator\'s and is not recomputed', () => {
  /* Deliberately inconsistent subtotals: the module must not "fix" the total. */
  const e = constructionEstimateFrom({ ...result, totalCost: 100 }, ctx);
  assert.equal(e.cost.likely, 100);
  assert.equal(e.internal.totalCost, 100);
});

/* ── the breakdown the customer may see ──────────────────────────────────── */

test('phases are priced in the order the work happens', () => {
  assert.deepEqual(phaseLinesFrom(result), [
    { kind: 'phase', label: 'Set-up and protection', cost: 1000 },
    { kind: 'phase', label: 'Demolition', cost: 7000 },
    { kind: 'phase', label: 'Framing', cost: 13000 },
  ]);
});

test('a phase line carries no quantity to divide a rate out of', () => {
  for (const line of phaseLinesFrom(result)) {
    assert.deepEqual(Object.keys(line).sort(), ['cost', 'kind', 'label']);
  }
});

test('a phase with nothing costed against it is left out, not drawn at zero', () => {
  /* "Clean-up and hand-over" is in the steps and on no line. */
  assert.equal(phaseLinesFrom(result).some((l) => /Clean-up/.test(l.label)), false);
});

test('a line whose phase matched no step still reaches the total', () => {
  const odd = {
    ...result,
    labor: [...result.labor, { phase: 'Rough-in (electrical)', totalCost: 2500 }],
  };
  const lines = phaseLinesFrom(odd);
  assert.equal(lines.at(-1)?.label, 'Rough-in (electrical)');
  assert.equal(lines.reduce((t, l) => t + l.cost, 0), 23500);
});

test('a line with no phase at all is named rather than dropped', () => {
  const lines = phaseLinesFrom({ processSteps: [], materials: [{ totalCost: 50 }], labor: [] });
  assert.deepEqual(lines, [{ kind: 'phase', label: 'Other work', cost: 50 }]);
});

/* ── the working stays internal ──────────────────────────────────────────── */

test('the materials, the hours and the rates are kept under `internal`', () => {
  const e = constructionEstimateFrom(result, ctx);
  assert.equal(e.internal.materials.length, 2);
  assert.equal(e.internal.labor.length, 3);
  /* And not at the top level, where a projection might pass them through. */
  assert.equal((e as any).materials, undefined);
  assert.equal((e as any).labor, undefined);
});

test('what they told us is read back, as they wrote it', () => {
  const e = constructionEstimateFrom(result, ctx);
  assert.equal(e.customerScope, 'Two storey addition off the back, 24 by 16');
  assert.equal(e.customerEmail, 'someone@example.com');
  assert.equal(e.address, '12 Elm St');
});

/* ── the ceilings Eric set ───────────────────────────────────────────────── */

test('three a day, per account, with the date in the key', () => {
  assert.equal(CONSTRUCTION_DAILY_LIMIT, 3);
  assert.equal(constructionDayKey('Someone@Example.com', '2026-12-08'),
    'construction_estimate:2026-12-08:someone@example.com');
  /* A different day is a different key, so nothing has to be reset. */
  assert.notEqual(
    constructionDayKey('a@b.com', '2026-12-08'),
    constructionDayKey('a@b.com', '2026-12-09'),
  );
});

test('thirty days, and an expired one is told so rather than hidden', () => {
  assert.equal(ESTIMATE_VALID_DAYS, 30);
  assert.equal(validUntilFrom(NOW), '2027-01-07T12:00:00.000Z');

  const e = constructionEstimateFrom(result, ctx);
  assert.equal(estimateExpired(e, '2026-12-30T12:00:00.000Z'), false);
  assert.equal(estimateExpired(e, '2027-01-08T12:00:00.000Z'), true);
  /* A record with no expiry is not expired — every estimate before today. */
  assert.equal(estimateExpired({}, NOW), false);
});

/* ── the rules the route has to keep ─────────────────────────────────────── */

/*
 * Asserted on the source, because these are wiring rather than arithmetic and
 * there is no server to call here. Every one of them is a decision Eric made
 * in writing, and each would fail silently if it were dropped: a missing
 * acknowledgement costs us the evidence, a counter written after the model
 * costs us the ceiling, and an approval anybody can give costs us the price.
 */
test('the route keeps the four rules Eric set', () => {
  const route = readFileSync('supabase/functions/server/projectEstimate.tsx', 'utf8');

  /* An account, which is the answer to what this call costs. */
  assert.match(route, /needsAccount: true/);
  assert.match(route, /verifiedActor\(c\)/);

  /* Three a day, from the constant rather than a number typed here. */
  assert.match(route, /CONSTRUCTION_DAILY_LIMIT/);
  assert.doesNotMatch(route, /used >= 3/, 'the ceiling must come from the constant');

  /* The tick is a precondition, and the refusal hands back the words. */
  assert.match(route, /acknowledged !== true/);

  /* THE COUNTER IS WRITTEN BEFORE THE ESTIMATOR RUNS. A crash between the two
     must cost the visitor an attempt, not cost us an uncounted estimate. */
  const countAt = route.indexOf('kv.set(key, used + 1)');
  const modelAt = route.indexOf('await runEstimator(');
  assert.ok(countAt > -1 && modelAt > -1);
  assert.ok(countAt < modelAt, 'the day counter must be written before the model is called');

  /* Priced with the company's figures: the repricer, the measured factors and
     the saved settings — the three things `quotePricingContext` exists for. */
  assert.match(route, /repriceEstimate\(raw, repricerDeps\(ctx\)\)/);
  assert.match(route, /ctx\.factors/);
  assert.match(route, /ctx\.settings/);

  /* No budget figure reaches the estimator — it would shape the takeoff. */
  assert.doesNotMatch(route, /estimatedValue:/);
});

test('approval is administrators only, and never changes the figure', () => {
  const route = readFileSync('supabase/functions/server/projectEstimate.tsx', 'utf8');
  const approve = route.slice(route.indexOf('projectEstimateRouter.post("/:id/approve"'));
  assert.match(approve, /if \(!who\.admin\)/);
  assert.match(approve, /Administrator access is required to approve/);
  /* The price, the flag and the reasons are all left alone. */
  assert.doesNotMatch(approve, /cost:/);
  assert.doesNotMatch(approve, /needsSiteVisit:/);
  assert.doesNotMatch(approve, /siteVisitReasons:/);
});

test('the customer never gets the working', () => {
  const route = readFileSync('supabase/functions/server/projectEstimate.tsx', 'utf8');
  /* Every reply goes through the stripper, so a new one cannot forget. */
  const replies = route.match(/estimate: [a-zA-Z]+\(/g) || [];
  assert.ok(replies.length >= 3, 'expected every estimate reply to be wrapped');
  for (const r of replies) assert.match(r, /withoutInternal\(/);
});
