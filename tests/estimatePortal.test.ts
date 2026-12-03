/**
 * A customer portal for somebody who never made an account.
 *
 * Eric, 2026-11-20: *"give them a portal on confirmation a customer portal"*.
 *
 * WHY POSSESSION OF THE LINK, AND NOT A LOGIN
 *
 * The contact details on one of these are UNVERIFIED, and the rest of this
 * flow is careful about that: `confirm-anonymous` refuses to write the
 * address to `customerEmail` precisely because an unverified one would let
 * anybody claim somebody else's estimate by typing their email. Issuing a
 * login keyed on the same detail would hand over exactly what that refusal
 * protects.
 *
 * So the token is the credential — filed by hash, expiring, read-only —
 * reusing `shareToken.ts` rather than growing a second system beside it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  estimateTokenKey, estimatePortalRecord, estimatePortalUsable,
  estimatePortalUrl, customerStageOf, customerEstimateView,
  NEVER_IN_A_CUSTOMER_VIEW, customerFacingLines, withoutRateCard,
  NOT_IN_A_CUSTOMER_ESTIMATE,
} from '../supabase/functions/server/estimatePortal.ts';

const NOW = '2026-11-20T01:15:29.017Z';

/* ── the token ───────────────────────────────────────────────────────────── */

test('the token is filed by hash, never in the clear', () => {
  assert.equal(estimateTokenKey('abc123'), 'estimate_token:abc123');
});

test('a fresh link works and a stale one does not', () => {
  const record = estimatePortalRecord('est_1', NOW);
  assert.equal(record.quoteId, 'est_1');

  assert.equal(estimatePortalUsable(record, Date.parse(NOW) + 1000), true);
  assert.equal(
    estimatePortalUsable(record, Date.parse(record.expiresAt) + 1000), false,
    'an expired link is dead',
  );
  assert.equal(
    estimatePortalUsable({ ...record, revokedAt: NOW }, Date.parse(NOW) + 1000), false,
    'a revoked link is dead',
  );
  assert.equal(estimatePortalUsable(null, Date.now()), false);
  assert.equal(
    estimatePortalUsable({ ...record, expiresAt: 'nonsense' } as any, Date.parse(NOW)), false,
    'an unreadable expiry fails closed rather than lasting forever',
  );
});

test('the url is a bare path, which survives a text message', () => {
  assert.equal(
    estimatePortalUrl('https://example.com/', 'tok123'),
    'https://example.com/my-estimate/tok123',
  );
  assert.match(estimatePortalUrl('https://example.com', 'a/b c'), /my-estimate\/a%2Fb%20c$/);
});

/* ── what the customer is told ───────────────────────────────────────────── */

test('each state says something the person waiting can act on', () => {
  assert.equal(customerStageOf('confirmation-requested').stage, 'with-us');
  assert.match(customerStageOf('confirmation-requested').says, /somebody will call you/i);
  assert.equal(customerStageOf('needs-visit').stage, 'needs-visit');
  assert.equal(customerStageOf('scheduled').stage, 'scheduled');
  assert.equal(customerStageOf('declined').stage, 'declined');
});

/**
 * An unknown state reads as "with us", which is true of every state this flow
 * can reach and is the safe thing to say about one it cannot.
 */
test('an unrecognised state does not leak and does not alarm', () => {
  for (const s of [undefined, null, '', 'internal-triage-step-4']) {
    const out = customerStageOf(s);
    assert.equal(out.stage, 'with-us');
    assert.ok(out.says.length > 0);
  }
});

/* ── the projection ──────────────────────────────────────────────────────── */

/** An estimate shaped like the real stored one, internals and all. */
const stored = {
  id: 'est_1795137240769_1tzs30',
  status: 'confirmation-requested',
  userId: 'anon:2026-11-20',
  customerEmail: '',
  anonContact: { name: 'Garage Cleanout Test', phone: '(603) 555-0199', email: '' },
  customerScope: 'Whole garage clear-out — everything except the blue tool chest.',
  customerNotes: 'Flat driveway, no stairs.',
  customerMessage: null,
  confirmationRequestedAt: NOW,
  cost: { low: 720, likely: 1112, high: 1589 },
  volumeCuYd: { likely: 24.5 },
  loads: 2,
  lines: [{ label: 'Load out and haul', cost: 275.63 }],
  needsSiteVisit: true,
  siteVisitReasons: ['suspected asbestos — this has to be tested'],
  excluded: [{ name: 'Blue tool chest' }],
  refused: [{ id: 'liquids', why: 'Household hazardous waste.' }],
  notes: ['Some items were read with low confidence.'],
  mediaRefs: ['storage://project-photos/guest/trash-estimate/1795134856260_garage-cleanout.jpg'],
  workRequestId: null,
  signupOffer: null,
};

test('the customer sees their job', () => {
  const view: any = customerEstimateView(stored);

  assert.equal(view.id, stored.id);
  assert.equal(view.stage, 'with-us');
  assert.equal(view.cost.likely, 1112);
  assert.equal(view.loads, 2);
  assert.equal(view.needsSiteVisit, true);
  assert.deepEqual(view.siteVisitReasons, stored.siteVisitReasons);
  assert.equal(view.scope, stored.customerScope);
  assert.equal(view.access, stored.customerNotes);
  assert.equal(view.name, 'Garage Cleanout Test', 'greeted by the name they gave');
});

/**
 * THE PROJECTION IS A NAMED LIST, AND THIS IS THE ASSERTION THAT KEEPS IT ONE.
 *
 * A denylist leaks by default the moment somebody adds a field upstream and
 * forgets this file. The view is built from a fixed set instead, so this test
 * is a statement that the set is right rather than a second line of defence.
 */
test('nothing internal travels with it', () => {
  const view = customerEstimateView(stored) as Record<string, unknown>;
  const wire = JSON.stringify(view);

  for (const field of NEVER_IN_A_CUSTOMER_VIEW) {
    assert.equal(field in view, false, `${field} is being sent to the customer`);
  }
  assert.ok(!wire.includes('anon:2026-11-20'), 'the metering principal leaked');
  assert.ok(!wire.includes('storage://'), 'the photo storage paths leaked');
  assert.ok(!wire.includes('(603) 555-0199'), 'their phone number is echoed back over an open link');
});

test('a missing or junk estimate yields nothing rather than a half view', () => {
  assert.equal(customerEstimateView(null), null);
  assert.equal(customerEstimateView(undefined), null);
  assert.equal(customerEstimateView({}), null);
});

test('arrays stay arrays even when the record is missing them', () => {
  const view: any = customerEstimateView({ id: 'e', status: 'needs-visit' });
  for (const k of ['lines', 'siteVisitReasons', 'excluded', 'refused', 'notes']) {
    assert.ok(Array.isArray(view[k]), `${k} should be an array, so the page can map it`);
  }
});

/* ── the rate card ──────────────────────────────────────────── */


/**
 * Eric, 2026-11-29: *"we can hide the rates disposal rate. show the trip cost
 * minimum cost and the final rate as well as the tire cost fridge,
 * electronics exc"*.
 *
 * The leak was never the staff-only /rates endpoint. It was the itemisation:
 * a quantity beside an amount is the rate it came from, so 5 crew hours
 * against $200 is the labour rate and 2.4 tons against $264 is the gate fee.
 */
const priced = [
  { kind: 'demolition', label: 'Demolition labour', quantity: 2, unit: 'crew hours', unitCost: 40, cost: 80 },
  { kind: 'labour', label: 'Load out and haul', quantity: 5, unit: 'crew hours', unitCost: 40, cost: 200, from: '15 cu yd at 3 cu yd per crew hour' },
  { kind: 'disposal', label: 'Disposal — mixed household', quantity: 2.4, unit: 'tons', unitCost: 110, cost: 264, from: '16 cu yd at 0.15 tons per cu yd' },
  { kind: 'trip', label: 'Truck and dump fee', quantity: 1, unit: 'trips', unitCost: 85, cost: 85 },
  { kind: 'surcharge', label: 'Tyres', quantity: 2, unit: 'items', unitCost: 15, cost: 30 },
  { kind: 'surcharge', label: 'Fridge or freezer', quantity: 1, unit: 'item', unitCost: 45, cost: 45 },
  { kind: 'minimum', label: 'Minimum charge', quantity: 1, unit: 'job', unitCost: 0, cost: 0 },
];

test('labour and disposal become one amount, and nothing divides out', () => {
  const lines = customerFacingLines(priced);

  const merged = lines.filter((l: any) => l.kind === 'work');
  assert.equal(merged.length, 1, 'labour, demolition and disposal are one line');
  assert.equal(merged[0].cost, 544, '80 + 200 + 264, so the breakdown still adds up');
  assert.equal(merged[0].quantity, undefined, 'a quantity beside it would give back the rate');
  assert.equal(merged[0].unitCost, undefined);
  assert.equal(merged[0].unit, undefined);

  const wire = JSON.stringify(lines);
  assert.ok(!wire.includes('110'), 'the gate fee per ton is on the wire');
  assert.ok(!wire.includes('crew hour'), 'the crew-hour productivity rate is on the wire');
  assert.ok(!wire.includes('tons per cu yd'), 'the tonnage conversion is on the wire');
});

test('the trip, the minimum and the per-item surcharges keep their quantities', () => {
  const lines = customerFacingLines(priced);
  const by = (label: string) => lines.find((l: any) => l.label === label) as any;

  assert.equal(by('Truck and dump fee').quantity, 1, 'Eric: show the trip cost');
  assert.equal(by('Truck and dump fee').cost, 85);
  assert.equal(by('Minimum charge').quantity, 1, 'Eric: show the minimum cost');
  assert.equal(by('Tyres').cost, 30, 'Eric: show the tire cost');
  assert.equal(by('Fridge or freezer').cost, 45, 'Eric: fridge, electronics exc');
});

test('the lines still sum to what the customer was quoted', () => {
  const total = (ls: any[]) => Math.round(ls.reduce((n, l) => n + (Number(l.cost) || 0), 0) * 100) / 100;
  assert.equal(total(customerFacingLines(priced)), total(priced));
});

test('the order the job was priced in survives the merge', () => {
  const labels = customerFacingLines(priced).map((l: any) => l.label);
  assert.deepEqual(labels, [
    'Labour, loading and disposal',
    'Truck and dump fee',
    'Tyres',
    'Fridge or freezer',
    'Minimum charge',
  ]);
});

test('a record with nothing to merge is left exactly as it was', () => {
  const only = [{ kind: 'trip', label: 'Truck and dump fee', quantity: 1, unit: 'trips', cost: 85 }];
  assert.deepEqual(customerFacingLines(only), only);
  assert.deepEqual(customerFacingLines(undefined), []);
  assert.deepEqual(customerFacingLines('nonsense'), []);
});

test('the divisors and the stored rate card do not travel with an estimate', () => {
  const view = withoutRateCard({
    ...stored,
    tons: 2.4,
    labourHours: 7,
    lines: priced,
    evidence: { rates: { laborPerHour: 40, disposalPerTon: { 'mixed-household': 110 }, minimum: 125 } },
  });

  for (const field of NOT_IN_A_CUSTOMER_ESTIMATE) {
    assert.equal(field in view, false, field + ' is being sent to the customer');
  }
  const wire = JSON.stringify(view);
  assert.ok(!wire.includes('laborPerHour'), 'the rate card rode out on evidence');
  assert.ok(!wire.includes('disposalPerTon'), 'the rate card rode out on evidence');

  assert.equal(view.cost.likely, 1112, 'the price itself is untouched');
  assert.equal(view.lines.length, 5, 'and the breakdown is still a breakdown');
});

test('withoutRateCard does not invent an estimate out of nothing', () => {
  assert.equal(withoutRateCard(null), null);
  assert.equal(withoutRateCard(undefined), undefined);
});

/**
 * The portal is one of four exits, and this is the one that proves it uses the
 * same redaction as the other three rather than a second copy of the rule.
 */
test('the portal view carries the merged breakdown, not the itemised one', () => {
  const view: any = customerEstimateView({ ...stored, lines: priced });
  assert.equal(view.lines.filter((l: any) => l.kind === 'work').length, 1);
  assert.ok(!JSON.stringify(view.lines).includes('crew hour'));
});

test('every customer exit on the estimator goes through the redaction', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));

  /*
   * FOUR EXITS, AND A FIFTH THAT MUST NOT BE REDACTED.
   *
   * /read, ask-us-to-confirm, confirm-anonymous and the customer's own
   * GET /estimates/:id all answer a record to somebody who is not staff.
   * /estimates/:id/schedule is staff only and keeps the working — the office
   * argues about a disputed number with the hours and the tonnage in front of
   * it, which is the whole reason the stored record keeps them.
   */
  assert.match(code, /isStaffActor\(c\) \? estimate : withoutRateCard\(estimate\)/, '/read ships the rate card');
  assert.match(code, /estimate: withoutRateCard\(updated\), portalUrl/, 'confirm-anonymous ships the rate card');
  assert.match(code, /estimate: \{ \.\.\.withoutRateCard\(priced\), media \}/, 'the single read ships the rate card');
  assert.match(code, /staff \? priced : priced\.map/, 'the list ships the rate card to customers');

  const alreadyBranches = code.match(/already: true/g) || [];
  assert.equal(alreadyBranches.length, 2, 'both already-asked branches still exist');
  assert.equal(
    (code.match(/estimate: withoutRateCard\(record\), already: true/g) || []).length,
    2,
    'an already-asked estimate is answered with the rate card still on it',
  );
});

test('the panel prints a quantity only when a line has one', () => {
  const panel = read('src/app/components/portals/TrashEstimatePanel.tsx');
  assert.match(panel, /l\.quantity == null/, 'a merged line would render "undefined undefined"');
  assert.match(panel, /Number\.isFinite\(Number\(estimate\.labourHours\)\)/, 'crew hours are printed unconditionally');
});

/* ── the wiring ──────────────────────────────────────────────────────────── */

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

test('confirming a price mints the portal and hands back the link', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));
  assert.match(code, /estimatePortalRecord\(id, nowIso\)/, 'no portal is minted on confirmation');
  assert.match(code, /portalUrl/, 'the link is not returned, so nobody can be given it');
});

/**
 * The read has to be reachable with no session — the people it is for have
 * never had one. That is the whole bug this flow has already hit twice.
 */
test('the portal read is public, and the page is routed', () => {
  const server = strip(read('supabase/functions/server/trash-estimator.tsx'));
  assert.match(
    server, /method === "GET" && path\.includes\("\/trash-estimator\/portal\/"\)/,
    'the portal read demands a session again',
  );

  /*
   * BOTH GATES, because the router allowance alone was not enough. The outer
   * tier check in index.tsx refuses first, so the portal answered 401 to
   * every caller including the ones holding a good link. Found by asking for
   * a made-up token and reading the status code: 401 and 404 both look like
   * "no" until you check which.
   */
  const index = strip(read('supabase/functions/server/index.tsx'));
  assert.match(
    index, /'\/trash-estimator\/portal\/'/,
    'the outer auth tier refuses the portal again, so every link 401s',
  );

  const app = strip(read('src/app/App.tsx'));
  assert.match(app, /'my-estimate'/, 'the page is not public');
  assert.match(app, /PREFIX_ROUTES[^\n]*my-estimate/, 'the token in the path will not route');
});

/* ── the drive, on the customer's own page ───────────────────────────────── */

/*
 * The travel line is a new `kind`, and `customerFacingLines` passes anything
 * it does not merge straight through. These pin that, because the failure mode
 * is the one the quote projections already taught: a line silently dropped
 * from a view whose total still includes it, so the breakdown does not add up
 * and the page looks like it is hiding something.
 */
test('a travel line reaches the customer, itemised, with its own arithmetic', () => {
  const lines = customerFacingLines([
    { kind: 'labour', label: 'Load out and haul', cost: 200, quantity: 5, unitCost: 40 },
    { kind: 'disposal', label: 'Disposal — wood', cost: 100, quantity: 1, unitCost: 100 },
    { kind: 'trip', label: 'Truck and dump fee', cost: 85, quantity: 1, unitCost: 85 },
    {
      kind: 'travel', label: 'Travel beyond our area', cost: 40,
      quantity: 20, unitCost: 2, from: '01970 is about 25 miles out',
    },
  ]);

  const travel = lines.find((l: any) => l.kind === 'travel');
  assert.ok(travel, 'the travel line must survive the projection');
  assert.equal(travel.cost, 40);
  assert.equal(travel.quantity, 20, 'the miles stay — this line IS the price, not a rate behind one');
  assert.ok(String(travel.from).includes('01970'));
});

test('the lines a customer sees add up to what the travel line was added to', () => {
  const stored = [
    { kind: 'labour', label: 'Load out and haul', cost: 200 },
    { kind: 'disposal', label: 'Disposal — wood', cost: 100 },
    { kind: 'trip', label: 'Truck and dump fee', cost: 85 },
    { kind: 'travel', label: 'Travel beyond our area', cost: 40 },
  ];
  const shown = customerFacingLines(stored);
  const sumOf = (ls: any[]) => Math.round(ls.reduce((s, l) => s + (Number(l.cost) || 0), 0) * 100) / 100;
  assert.equal(sumOf(shown), sumOf(stored));
});

test('the postcode is read back on the customer view, like the rest of what they told us', () => {
  const view = customerEstimateView({
    id: 'est_1', status: 'issued', zip: '03079',
    cost: { low: 1, likely: 2, high: 3 }, lines: [],
  });
  assert.equal(view!.zip, '03079');
});

test('an estimate priced before postcodes were asked for reads back null, not undefined', () => {
  const view = customerEstimateView({
    id: 'est_2', status: 'issued', cost: { low: 1, likely: 2, high: 3 }, lines: [],
  });
  assert.equal(view!.zip, null);
});
