/**
 * A junk estimate asking to be confirmed has to become a job.
 *
 * Eric, 2026-12-02: "why am i not getting the requests?" — because
 * `workRequestId` was null on all eight estimates in production. The field
 * existed and nothing ever filled it, so four confirmation requests had sat
 * unread since 14 November with no job, no pipeline entry and no screen that
 * would show them again.
 *
 * The fixture is a real record, `estimate:est_1795137240769_1tzs30`, read out
 * of production — six lines that sum to exactly its `cost.likely`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contactFromEstimate, reachable, workRequestFromEstimate,
  splitEstimateLines, linesTotal, draftFromEstimate,
} from '../supabase/functions/server/estimateToRequest.ts';

const NOW = '2026-12-02T23:30:00.000Z';

/** The production record, in the fields that matter. */
const estimate = () => ({
  id: 'est_1795137240769_1tzs30',
  createdAt: '2026-11-20T01:14:00.769Z',
  status: 'confirmation-requested',
  customerEmail: '',
  anonContact: { name: 'Garage Cleanout Test', email: '', phone: '(603) 555-0199' },
  customerMessage: 'Single-width garage, door opens straight onto a flat driveway.',
  customerScope: 'Garage cleanout',
  pricingBasis: 'photo-takeoff',
  needsSiteVisit: true,
  siteVisitReasons: ['could not see behind the pile'],
  volumeCuYd: 25.45,
  loads: 2,
  labourHours: 6.36,
  mediaRefs: ['storage://project-photos/a.jpg'],
  cost: { low: 720.25, likely: 1112.14, high: 1589.04 },
  lines: [
    { kind: 'labour', label: 'Load out and haul', unit: 'crew hours', quantity: 6.36, unitCost: 45, cost: 286.31, from: '25.45 cu yd at 4 cu yd per crew hour' },
    { kind: 'disposal', label: 'Disposal — wood', unit: 'tons', quantity: 0.98, unitCost: 100, cost: 97.75, from: '5.75 cu yd at 0.17 tons per cu yd' },
    { kind: 'disposal', label: 'Disposal — appliance', unit: 'tons', quantity: 0.04, unitCost: 130, cost: 4.68, from: '0.3 cu yd at 0.12 tons per cu yd' },
    { kind: 'disposal', label: 'Disposal — mixed household', unit: 'tons', quantity: 2.22, unitCost: 220, cost: 488.4, from: '11.1 cu yd at 0.2 tons per cu yd' },
    { kind: 'trip', label: 'Truck and dump fees (2)', unit: 'trips', quantity: 2, unitCost: 85, cost: 170, from: '25.45 cu yd in a 15 cu yd truck' },
    { kind: 'surcharge', label: 'Mattress or box spring', unit: 'item', quantity: 1, unitCost: 65, cost: 65, from: 'Floral upholstered item at far right' },
  ],
});

/* ── who to ring ─────────────────────────────────────────────────────────── */

test('THE CONTACT COMES FROM anonContact, not customerEmail', () => {
  /*
   * The anonymous route stores contact details there deliberately:
   * `customerEmail` means "the account that owns this", and an unverified
   * address in it would let anybody claim an estimate by typing an email they
   * do not control.
   */
  const contact = contactFromEstimate(estimate());
  assert.equal(contact.name, 'Garage Cleanout Test');
  assert.equal(contact.phone, '(603) 555-0199');
  assert.equal(contact.email, '', 'they gave a phone and no email');
  assert.equal(reachable(contact), true, 'a phone is enough to ring somebody');
});

test('a signed-in estimate uses the account email', () => {
  const contact = contactFromEstimate({ customerEmail: 'Someone@Example.com', anonContact: null });
  assert.equal(contact.email, 'someone@example.com');
  assert.equal(reachable(contact), true);
});

test('NO WAY TO REACH THEM IS WORSE THAN NO LEAD', () => {
  assert.equal(reachable(contactFromEstimate({})), false);
  assert.equal(reachable(contactFromEstimate({ anonContact: { name: 'X', email: '', phone: '' } })), false);
});

/* ── the work request, which is the job ──────────────────────────────────── */

test('THE REQUEST IS THE JOB, in the field spellings the store reads', () => {
  const wr = workRequestFromEstimate(estimate(), { id: 'wr_test_1', now: NOW })!;
  /* persistWorkRequest and every reader downstream key on these, not on
     tidier names. */
  assert.equal(wr.client_email, '');
  assert.equal(wr.client_name, 'Garage Cleanout Test');
  assert.equal(wr.client_phone, '(603) 555-0199');
  assert.equal(wr.created_at, NOW);
  assert.equal(wr.id, 'wr_test_1');

  /* `pending` is what POST /work-requests writes and what the pipeline reads
     as work waiting on the office. An invented status is one no board
     filters on. */
  assert.equal(wr.status, 'pending');
  assert.equal(wr.serviceType, 'trash_demo', 'routed like every other junk job');
  assert.equal(wr.estimateId, 'est_1795137240769_1tzs30', 'linked, so neither record is an orphan');
  assert.equal(wr.pricingBasis, 'photo-takeoff');
});

test('the description tells whoever picks it up what they are looking at', () => {
  const wr = workRequestFromEstimate(estimate(), { id: 'wr_1', now: NOW })!;
  assert.match(wr.description, /Garage cleanout/);
  assert.match(wr.description, /What they told us: Single-width garage/);
  assert.match(wr.description, /Priced from photographs/);
  assert.match(wr.description, /25\.45 cu yd/);
  assert.match(wr.description, /NEEDS A SITE VISIT/, 'the estimator said so, so it is said here');
  assert.match(wr.description, /could not see behind the pile/);
});

test('refused items are named, because somebody is about to turn up for them', () => {
  const wr = workRequestFromEstimate({
    ...estimate(),
    refused: [{ label: 'Propane cylinders' }],
  }, { id: 'wr_1', now: NOW })!;
  assert.match(wr.description, /REFUSED ITEMS: Propane cylinders/);
});

test('an estimate with no id makes nothing', () => {
  assert.equal(workRequestFromEstimate({}, { id: 'wr_1', now: NOW }), null);
  assert.equal(workRequestFromEstimate(null, { id: 'wr_1', now: NOW }), null);
});

test('the photographs travel as refs, never as images', () => {
  const wr = workRequestFromEstimate(estimate(), { id: 'wr_1', now: NOW })!;
  assert.deepEqual(wr.mediaRefs, ['storage://project-photos/a.jpg']);
  assert.ok(!JSON.stringify(wr).includes('data:'), 'stripBase64 would null a data uri anyway');
});

/* ── the lines, put where a junk job wants them ──────────────────────────── */

test('JUNK HAS NO MATERIALS — nothing is bought', () => {
  const draft = draftFromEstimate(estimate(), 'wr_1', NOW)!;
  assert.deepEqual(draft.quote.materialItems, [],
    'forcing tonnage into material rows prices something that was never purchased');
});

test('labour becomes a labour row, hours at an hourly rate', () => {
  const { laborItems } = splitEstimateLines(estimate());
  assert.equal(laborItems.length, 1);
  assert.equal(laborItems[0].role, 'Load out and haul');
  assert.equal(laborItems[0].hours, 6.36);
  assert.equal(laborItems[0].hourlyRate, 45);
  assert.equal(laborItems[0].totalCost, 286.31);
  /* The estimator's own sentence, because the first question about any figure
     here is where it came from. */
  assert.match(laborItems[0].description, /4 cu yd per crew hour/);
});

test('DISPOSAL, TRIPS AND SURCHARGES GO TO additionalCosts', () => {
  const { additionalCosts } = splitEstimateLines(estimate());
  assert.equal(additionalCosts.length, 5);
  assert.deepEqual(additionalCosts.map((a) => a.kind),
    ['disposal', 'disposal', 'disposal', 'trip', 'surcharge']);

  const mixed = additionalCosts.find((a) => a.name === 'Disposal — mixed household')!;
  assert.equal(mixed.unit, 'tons');
  assert.equal(mixed.quantity, 2.22);
  assert.equal(mixed.unitCost, 220);
  assert.equal(mixed.amount, 488.4);
  /* "2 trips" and "2.22 tons" are not the same sentence. */
  assert.equal(additionalCosts.find((a) => a.kind === 'trip')!.unit, 'trips');
});

test('the lines foot to the figure the customer was shown', () => {
  assert.equal(linesTotal(estimate()), 1112.14);
  assert.equal(estimate().cost.likely, 1112.14, 'they agree on the real record');
});

/* ── the draft the editor opens ──────────────────────────────────────────── */

test('THE DRAFT OPENS AT THE PRICE THEY WERE QUOTED', () => {
  const draft = draftFromEstimate(estimate(), 'wr_1', NOW)!;
  assert.equal(draft.quote.total, 1112.14);
  assert.equal(draft.quote.subtotals.labor, 286.31);
  assert.equal(draft.quote.subtotals.other, 825.83);
  assert.equal(draft.quote.subtotals.materials, 0);
  assert.equal(draft.workRequestId, 'wr_1');
  assert.equal(draft.estimateId, 'est_1795137240769_1tzs30');
});

test('ZERO MARGIN, because the lines are already charge-out prices', () => {
  /*
   * Labour at $45/hr and disposal at $100-$220/ton are `source: 'your-rate'`
   * — what the customer is charged, not what it costs us. Marking those up
   * would bill the markup twice, which is the same "two subtotals" fault that
   * kept receipts out of the blob route.
   */
  const draft = draftFromEstimate(estimate(), 'wr_1', NOW)!;
  assert.equal(draft.quote.overheadPercent, 0);
  assert.equal(draft.quote.profitPercent, 0);
  assert.equal(draft.quote.contingencyPercent, 0);
});

test("THE SHOWN FIGURE WINS if the lines ever disagree with it", () => {
  /*
   * Billing somebody a figure they were never shown is the fault this area
   * keeps producing. The lines become the explanation, not the authority.
   */
  const drifted = { ...estimate(), cost: { low: 1, likely: 999.99, high: 2000 } };
  assert.equal(draftFromEstimate(drifted, 'wr_1', NOW)!.quote.total, 999.99);
  assert.equal(linesTotal(drifted), 1112.14, 'the lines still say something else');
});

test('with no shown figure it falls back to the lines rather than zero', () => {
  const noCost = { ...estimate(), cost: null };
  assert.equal(draftFromEstimate(noCost, 'wr_1', NOW)!.quote.total, 1112.14);
});

test('the range and the warnings travel, so the editor can show them', () => {
  const draft = draftFromEstimate(estimate(), 'wr_1', NOW)!;
  assert.deepEqual(draft.quote.estimateRange, { low: 720.25, likely: 1112.14, high: 1589.04 });
  assert.equal(draft.quote.needsSiteVisit, true);
  assert.equal(draft.usedAI, true, 'a model read the photographs and the editor says so');
  assert.equal(draft.quote.customerName, 'Garage Cleanout Test');
});

test('no work request id, no draft', () => {
  assert.equal(draftFromEstimate(estimate(), '', NOW), null);
  assert.equal(draftFromEstimate(null, 'wr_1', NOW), null);
});

test('an estimate with no lines still drafts, at nothing, without crashing', () => {
  const bare = { id: 'est_x', cost: null, lines: null };
  const draft = draftFromEstimate(bare, 'wr_1', NOW)!;
  assert.equal(draft.quote.total, 0);
  assert.deepEqual(draft.quote.laborItems, []);
  assert.deepEqual(draft.quote.additionalCosts, []);
});

test('rubbish in the lines is skipped, not counted', () => {
  const messy = { ...estimate(), lines: [null, 'junk', {}, ...estimate().lines] };
  assert.equal(linesTotal(messy), 1112.14);
  const { laborItems, additionalCosts } = splitEstimateLines(messy);
  assert.equal(laborItems.length, 1);
  /*
   * A line with neither a name nor a figure carries no information, so it is
   * dropped rather than drawn as a $0 row labelled "Junk removal" on a
   * document a customer reads. These lines come from our own takeoff — a
   * malformed one is a bug, not somebody's stored record.
   */
  assert.equal(additionalCosts.length, 5);
});
