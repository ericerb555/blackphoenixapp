/**
 * Offering a few days, and letting the customer say "none of those".
 *
 * Eric, 2026-11-29: *"i would like to choose a few dates and times and send it
 * to the customer to confirm or request back a date and time"*.
 *
 * WHAT THESE TESTS ARE PROTECTING
 *
 *   1. A day the customer taps is one somebody can actually work. The offer is
 *      checked against the roster before it is sent AND again when it is
 *      accepted, because a week can pass in between.
 *   2. The body of an acceptance may name a slot id and nothing else. A date
 *      posted from a browser must never become a booking.
 *   3. A stale page cannot book the wrong day. Offers are replaceable, so slot
 *      ids are random rather than positional.
 *   4. The customer's screen never carries who is coming or how long it is
 *      booked for — one is a promise we cannot keep, the other is the divisor
 *      for the labour rate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_JUNK_SLOTS, DEFAULT_JUNK_HOURS, readSlotProposals, slotOfferRecord,
  customerSlotOffer, findOfferedSlot, readSlotRequest, slotOfferMessage,
  prettyDay, prettyTime, todayStamp,
} from '../supabase/functions/server/junkSlots.ts';
import { customerEstimateView, customerStageOf } from '../supabase/functions/server/estimatePortal.ts';

/* A fixed "now" so a test run in December does not start failing in January. */
const NOW = new Date('2026-11-29T15:00:00.000Z');
const SOON = '2026-12-03';
const LATER = '2026-12-04';

const ok = <T,>(result: any): T => {
  assert.equal(result.ok, true, `expected ok, got: ${result.error}`);
  return result;
};

/* ── reading what the office picked ──────────────────────────────────────── */

test('a day, a time and a person are all required', () => {
  assert.equal(readSlotProposals({ slots: [] }, NOW).ok, false);
  assert.equal(readSlotProposals({}, NOW).ok, false);

  const noTime = readSlotProposals({ slots: [{ date: SOON, employeeId: 'e1' }] }, NOW) as any;
  assert.equal(noTime.ok, false);
  assert.match(noTime.error, /time/);

  const noBody = readSlotProposals({ slots: [{ date: SOON, time: '09:00' }] }, NOW) as any;
  assert.equal(noBody.ok, false);
  assert.match(noBody.error, /who is going/i);
});

test('a date in the past is refused rather than offered', () => {
  const stale = readSlotProposals({ slots: [{ date: '2026-11-01', time: '09:00', employeeId: 'e1' }] }, NOW) as any;
  assert.equal(stale.ok, false);
  assert.match(stale.error, /in the past/);
});

test('today is still offerable — somebody ringing at nine wants this morning', () => {
  const today = todayStamp(NOW);
  const result = ok<any>(readSlotProposals({ slots: [{ date: today, time: '13:00', employeeId: 'e1' }] }, NOW));
  assert.equal(result.slots[0].date, today);
});

test('a few means a few', () => {
  const five = Array.from({ length: MAX_JUNK_SLOTS + 1 }, () => ({ date: SOON, time: '09:00', employeeId: 'e1' }));
  const result = readSlotProposals({ slots: five }, NOW) as any;
  assert.equal(result.ok, false);
  assert.match(result.error, new RegExp(String(MAX_JUNK_SLOTS)));
});

test('the same day, time and person twice is one slot', () => {
  const result = ok<any>(readSlotProposals({
    slots: [
      { date: SOON, time: '09:00', employeeId: 'e1' },
      { date: SOON, time: '09:00', employeeId: 'e1' },
      { date: LATER, time: '09:00', employeeId: 'e1' },
    ],
  }, NOW));
  assert.equal(result.slots.length, 2, 'two identical buttons is a page that looks broken');
});

test('hours are clamped, never trusted', () => {
  const result = ok<any>(readSlotProposals({
    slots: [
      { date: SOON, time: '09:00', employeeId: 'e1', hours: 400 },
      { date: LATER, time: '09:00', employeeId: 'e1', hours: 0 },
    ],
  }, NOW));
  assert.equal(result.slots[0].hours, 12, 'a four-hundred-hour junk job is a typo');
  assert.equal(result.slots[1].hours, DEFAULT_JUNK_HOURS, 'a zero-hour job books a van for no time');
});

/* ── the offer, and what the customer sees of it ─────────────────────────── */

const offerOf = () => slotOfferRecord(
  [
    { date: SOON, time: '09:00', employeeId: 'e1', employeeName: 'Dave', hours: 2 },
    { date: LATER, time: '13:00', employeeId: 'e2', employeeName: 'Sam', hours: 3 },
  ],
  { offeredBy: 'office@theblackphoenixcompany.com', offeredAt: NOW.toISOString() },
);

test('slot ids are random, so a replaced offer cannot be accepted by position', () => {
  const first = offerOf();
  const second = offerOf();

  assert.equal(first.slots.length, 2);
  for (const slot of first.slots) assert.match(slot.id, /^s_[0-9a-f]{10}$/);
  assert.notEqual(first.slots[0].id, second.slots[0].id, 'the same position must not be the same id');
  assert.notEqual(first.slots[0].id, first.slots[1].id);
});

test('the customer is not told who is coming, or for how long', () => {
  const offer = offerOf();
  const shown = customerSlotOffer({ slotOffer: offer });

  assert.equal(shown.length, 2);
  assert.deepEqual(Object.keys(shown[0]).sort(), ['date', 'id', 'time']);

  const wire = JSON.stringify(shown);
  assert.ok(!wire.includes('Dave'), 'a crew name turns a reassignment into a broken promise');
  assert.ok(!wire.includes('employeeId'), 'the employee id travelled');
  assert.ok(!wire.includes('"hours"'), 'the hours are the divisor for the labour rate');
  /*
   * NOT `!wire.includes('e1')`, which is what this said first and what made it
   * fail roughly one run in twenty — in the full suite, not alone, which is the
   * worst way to find out. Slot ids are ten random hex characters, so "e1"
   * turns up inside one by chance. The key-set assertion above is stronger than
   * any substring check anyway: it says what IS sent rather than guessing at
   * what is not.
   */
});

test('no offer is an empty list, never a crash', () => {
  assert.deepEqual(customerSlotOffer({}), []);
  assert.deepEqual(customerSlotOffer(null), []);
  assert.deepEqual(customerSlotOffer({ slotOffer: { slots: 'nonsense' } }), []);
});

/* ── accepting one ───────────────────────────────────────────────────────── */

test('an acceptance can only name a slot we offered', () => {
  const offer = offerOf();
  const estimate = { slotOffer: offer };

  const picked = findOfferedSlot(estimate, offer.slots[1].id);
  assert.equal(picked?.date, LATER, 'the day comes off the stored offer');
  assert.equal(picked?.employeeId, 'e2', 'and so does the person');
  assert.equal(picked?.hours, 3);

  assert.equal(findOfferedSlot(estimate, 's_deadbeef00'), null, 'a made-up id must not book anything');
  assert.equal(findOfferedSlot(estimate, ''), null);
  assert.equal(findOfferedSlot({}, offer.slots[0].id), null);
});

/* ── countering ──────────────────────────────────────────────────────────── */

test('a counter needs a day, and a time is optional', () => {
  const anyTime = ok<any>(readSlotRequest({ date: SOON }, NOW));
  assert.equal(anyTime.request.time, null, '"Thursday, any time" is a useful answer');

  const withTime = ok<any>(readSlotRequest({ date: SOON, time: '15:30' }, NOW));
  assert.equal(withTime.request.time, '15:30');

  assert.equal(readSlotRequest({}, NOW).ok, false);
  assert.equal(readSlotRequest({ date: '2026-11-01' }, NOW).ok, false, 'a day that has gone');
  assert.equal(readSlotRequest({ date: SOON, time: 'tea time' }, NOW).ok, false);
});

test('their words are kept, and bounded', () => {
  const result = ok<any>(readSlotRequest({ date: SOON, note: 'x'.repeat(5000) }, NOW));
  assert.equal(result.request.note.length, 500);
  assert.equal(ok<any>(readSlotRequest({ date: SOON, note: '' }, NOW)).request.note, null);
});

/* ── the message the office sends ────────────────────────────────────────── */

test('the message names every day and carries the link', () => {
  const offer = offerOf();
  const message = slotOfferMessage(offer, 'https://www.theblackphoenixcompany.com/my-estimate/abc123');

  assert.match(message, /December 3/, 'the first day is not in the message');
  assert.match(message, /December 4/, 'the second day is not in the message');
  assert.match(message, /9:00 AM/);
  assert.match(message, /1:00 PM/);
  assert.match(message, /my-estimate\/abc123/, 'nothing to answer on');
  assert.ok(!message.includes('Dave'), 'the crew is not the customer’s business');
});

test('a date prints as the day it is, not the evening before', () => {
  /*
   * `new Date('2026-12-01')` is midnight UTC, which is 7pm on 30 November in
   * New Hampshire. Formatting that gives the wrong day for half the year, and
   * it is the bug the parts-based constructor in `prettyDay` exists to avoid.
   */
  const printed = prettyDay('2026-12-01');
  assert.match(printed, /December 1\b/);
  assert.ok(!printed.includes('November'), 'the UTC parse is back');

  assert.equal(prettyTime('00:30'), '12:30 AM');
  assert.equal(prettyTime('12:00'), '12:00 PM');
  assert.equal(prettyTime('23:05'), '11:05 PM');
  assert.equal(prettyTime('nonsense'), 'nonsense');
});

/* ── what the portal page is handed ─────────────────────────────────────── */

test('the portal view carries the days, the booking and their own request', () => {
  const offer = offerOf();
  const view: any = customerEstimateView({
    id: 'est_1',
    status: 'dates-offered',
    slotOffer: offer,
    slotRequest: { date: LATER, time: null, note: 'after 3 if possible' },
  });

  assert.equal(view.slots.length, 2);
  assert.equal(view.booked, null);
  assert.equal(view.askedFor.date, LATER);
  assert.equal(view.askedFor.note, 'after 3 if possible');
  assert.ok(!JSON.stringify(view.slots).includes('Dave'));
});

test('once it is booked the view says which day, and not who', () => {
  const view: any = customerEstimateView({
    id: 'est_1',
    status: 'scheduled',
    scheduledFor: { date: SOON, time: '09:00', employeeId: 'e1', employeeName: 'Dave', hours: 2 },
  });

  assert.deepEqual(view.booked, { date: SOON, time: '09:00' });
  assert.ok(!JSON.stringify(view).includes('Dave'), 'the crew name reached the customer');
  assert.ok(!JSON.stringify(view).includes('"e1"'));
});

test('the waiting sentences tell them whose move it is', () => {
  assert.match(customerStageOf('dates-offered').says, /Pick the day/);
  assert.match(customerStageOf('dates-requested').says, /day you asked for|confirm it/i);
});

/* ── the wiring ──────────────────────────────────────────────────────────── */

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

test('the three routes exist, and only one of them can book', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));

  assert.match(code, /post\("\/estimates\/:id\/offer-slots"/, 'the office cannot offer dates');
  assert.match(code, /post\("\/portal\/:token\/accept-slot"/, 'the customer cannot accept one');
  assert.match(code, /post\("\/portal\/:token\/request-slot"/, 'the customer cannot ask for another');

  const accept = code.slice(code.indexOf('/portal/:token/accept-slot'), code.indexOf('/portal/:token/request-slot'));
  assert.match(accept, /findOfferedSlot\(estimate, body\?\.slotId\)/, 'a date from the body could become a booking');
  assert.match(accept, /bookJunkJob\(estimate, \{/, 'accepting does not write the appointment');
  assert.match(accept, /junkSchedulingGate\(estimate\)/, 'accepting skips the deposit gate');

  const request = code.slice(code.indexOf('/portal/:token/request-slot'));
  assert.ok(!request.includes('bookJunkJob'), 'asking for a day must never book one');
});

test('both ways of agreeing a day go through one booking function', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));
  assert.equal(
    (code.match(/async function bookJunkJob\(/g) || []).length,
    1,
    'two copies of the booking rules is one that forgets to check availability',
  );
  assert.equal(
    (code.match(/availabilityOn\(/g) || []).length,
    2,
    'availability is checked when the offer is made and again when it is accepted',
  );
  assert.match(code, /bookedVia: "office"/);
  assert.match(code, /bookedVia: "customer"/);
});

test('every day is checked against the roster before it is offered', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));
  const offer = code.slice(code.indexOf('/estimates/:id/offer-slots'), code.indexOf('estimateForPortalToken'));
  assert.match(offer, /junkSchedulingGate\(record\)/, 'dates offered before the deposit is paid');
  assert.match(offer, /availabilityOn\(/, 'a day nobody can work could be offered');
  assert.match(offer, /mintShareToken\(\)/, 'there is no link for them to answer on');
  assert.match(offer, /slotOfferMessage\(offer, portalUrl\)/, 'the office is left to write the message');
});

test('the portal POSTs are let through both gates, or the page cannot answer', () => {
  const router = strip(read('supabase/functions/server/trash-estimator.tsx'));
  assert.match(
    router,
    /c\.req\.method === "POST" && path\.includes\("\/trash-estimator\/portal\/"\)/,
    'the router refuses the customer their own page',
  );

  const wall = read('supabase/functions/server/index.tsx');
  const prefixes = wall.slice(wall.indexOf('const PUBLIC_PREFIXES'), wall.indexOf('const PUBLIC_GET_PREFIXES'));
  assert.match(prefixes, /'\/trash-estimator\/portal\/',/, 'a GET-only exemption answers 401 to a POST');
});

test('the office panel sends the dates and shows the message rather than the clipboard', () => {
  const panel = read('src/app/components/owner/JunkEstimatesPanel.tsx');
  assert.match(panel, /offer-slots/, 'the panel cannot send dates');
  assert.match(panel, /sent\[e\.id\]\.message/, 'the message is built but never shown');
  assert.ok(!/navigator\.clipboard/.test(panel), 'a refused clipboard write loses the link');
});

test('the portal page can pick a day and ask for another', () => {
  const page = read('src/app/pages/MyEstimate.tsx');
  assert.match(page, /accept-slot/, 'there is no way to pick a day');
  assert.match(page, /request-slot/, 'there is no way to say none of them work');
  assert.match(page, /\{ slotId \}/, 'the page posts more than a slot id');
});
