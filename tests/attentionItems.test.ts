/**
 * What needs the owner, counted rather than announced.
 *
 * Eric, 2026-11-30: "how dont we have some kind of blinking light or update on
 * the unitfied dashboard to show admin and owner actions are needed?"
 *
 * There WAS a badge. It was a literal typed into a component, removed the same
 * day along with the demo alerts that rendered identically to real ones. So the
 * bar for putting a light back is that every item is a filter over real
 * records, and a quiet day shows nothing at all.
 *
 * The quiet-day case is the most important test in this file. A light that is
 * sometimes nothing teaches people to ignore the times it is something.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attentionItems, needsAttention, hasUrgent,
} from '../supabase/functions/server/attentionItems.ts';

const NOW = new Date('2026-11-30T20:00:00.000Z');
const daysAgo = (n: number) =>
  new Date(NOW.getTime() - n * 86400000).toISOString();

const kinds = (items: ReturnType<typeof attentionItems>) => items.map((i) => i.kind);

/* ── the quiet day ───────────────────────────────────────────────────────── */

test('A QUIET SYSTEM SHOWS NOTHING', () => {
  assert.deepEqual(attentionItems({ now: NOW }), []);
  assert.deepEqual(attentionItems({
    now: NOW,
    payments: [{ id: 'p1', status: 'paid', amount: 100 }],
    /* Linked to the request, as a real quote is. */
    quotes: [{ id: 'q1', workRequestId: 'wr1', totalCost: 100, paymentSchedule: [{ id: 'd1', amount: 100 }] }],
    invoices: [{ id: 'i1', status: 'sent', createdAt: daysAgo(5) }],
    workRequests: [{ id: 'wr1', created_at: daysAgo(5) }],
    mail: { canSend: true },
  }), [], 'everything in order is not an alert');
  assert.equal(needsAttention([]), false);
  assert.equal(hasUrgent([]), false);
});

test('a demo payment is a decision, not a question', () => {
  // Four payments were marked `demo` by hand on 2026-11-30. Re-raising a
  // status somebody chose is how a light becomes noise.
  const items = attentionItems({
    now: NOW,
    payments: [{ id: 'p1', status: 'demo', amount: 199, createdAt: daysAgo(60) }],
  });
  assert.deepEqual(items, []);
});

/* ── money taken and not recorded ────────────────────────────────────────── */

test('AN UNCONFIRMED PAYMENT IS URGENT, with the money and the age', () => {
  /*
   * Michael's $17,000 deposit sat unrecorded for 31 minutes, and $278 of
   * subscriptions for weeks, because nothing ever looked again.
   */
  const items = attentionItems({
    now: NOW,
    payments: [
      { id: 'p1', status: 'pending_confirmation', chargedTotal: 17000, createdAt: daysAgo(0) },
      { id: 'p2', status: 'processing', amount: 79, createdAt: daysAgo(15) },
    ],
  });
  const money = items.find((i) => i.kind === 'payments-unconfirmed')!;
  assert.equal(money.severity, 'urgent');
  assert.equal(money.count, 2);
  assert.equal(money.amount, 17079);
  assert.match(money.title, /\$17,079\.00/);
  assert.match(money.detail!, /15 days old/);
  assert.ok(money.route, 'a light with nowhere to go is a nag');
});

test('it prefers the charged total, which is what left the customer', () => {
  const items = attentionItems({
    now: NOW,
    payments: [{ id: 'p1', status: 'pending_confirmation', amount: 5, chargedTotal: 5.45 }],
  });
  assert.equal(items[0].amount, 5.45);
});

/* ── mail ────────────────────────────────────────────────────────────────── */

test('MAIL NOT SENDING IS URGENT, and says the provider\'s own words', () => {
  /*
   * Five quote emails to Michael Saverse failed silently on 2026-11-25. The
   * status existed — only inside the quote editor, so he found out days later.
   */
  const items = attentionItems({
    now: NOW,
    mail: {
      canSend: false,
      domain: 'send.theblackphoenixcompany.com',
      summary: 'The domain is not verified.',
      action: 'Add the DNS records at resend.com/domains.',
    },
  });
  const mail = items.find((i) => i.kind === 'mail-cannot-send')!;
  assert.equal(mail.severity, 'urgent');
  assert.match(mail.detail!, /not verified/);
  assert.match(mail.detail!, /DNS records/, 'it says what to do');
});

test('mail we could not ask about is not mail that is broken', () => {
  // Absent is not false. A failed status check must not raise an alarm.
  assert.deepEqual(attentionItems({ now: NOW, mail: null }), []);
  assert.deepEqual(attentionItems({ now: NOW, mail: undefined }), []);
  assert.deepEqual(attentionItems({ now: NOW, mail: {} }), []);
});

/* ── a schedule that disagrees with its contract ─────────────────────────── */

test("MICHAEL'S SCHEDULE IS FLAGGED, measured against the agreed figure", () => {
  /*
   * His draws billed 52,031.47 against an agreed 51,269.18 — 762.29 over, on a
   * quote he had taken $17,000 against.
   */
  const items = attentionItems({
    now: NOW,
    quotes: [{
      id: 'q1', agreedTotal: 51269.18, totalCost: 53545.47,
      paymentSchedule: [
        { id: 'deposit', amount: 17000, status: 'paid' },
        { id: 'd2', amount: 20000 },
        { id: 'd3', amount: 10000 },
        { id: 'd4', amount: 5031.47 },
      ],
    }],
  });
  const drift = items.find((i) => i.kind === 'schedule-does-not-foot')!;
  assert.equal(drift.severity, 'urgent');
  assert.equal(drift.count, 1);
});

test('and it is NOT flagged once it foots', () => {
  const items = attentionItems({
    now: NOW,
    quotes: [{
      id: 'q1', agreedTotal: 51269.18,
      paymentSchedule: [
        { id: 'deposit', amount: 17000 }, { id: 'd2', amount: 20000 },
        { id: 'd3', amount: 10000 }, { id: 'd4', amount: 4269.18 },
      ],
    }],
  });
  assert.deepEqual(kinds(items), []);
});

test('a quote with no schedule yet is being written, not drifting', () => {
  assert.deepEqual(attentionItems({
    now: NOW,
    quotes: [{ id: 'q1', totalCost: 5000, paymentSchedule: [] }],
  }), []);
});

test('an unpriced quote is not drifting either', () => {
  assert.deepEqual(attentionItems({
    now: NOW,
    quotes: [{ id: 'q1', paymentSchedule: [{ id: 'd1', amount: 100 }] }],
  }), []);
});

/* ── work that was never quoted ──────────────────────────────────────────── */

test('AN UNQUOTED REQUEST IS RAISED — the thing Eric said he was never told about', () => {
  // "the work request did not automativally generate a quote and i didnt get
  // notified in my unified dash".
  const items = attentionItems({
    now: NOW,
    workRequests: [{ id: 'wr1', created_at: daysAgo(3), status: 'pending' }],
    quotes: [],
  });
  const unquoted = items.find((i) => i.kind === 'work-requests-unquoted')!;
  assert.equal(unquoted.count, 1);
  assert.equal(unquoted.severity, 'urgent', 'three days old is urgent');
  assert.match(unquoted.detail!, /3 days ago/);
});

test('one that came in today is soon, not urgent', () => {
  const items = attentionItems({
    now: NOW,
    workRequests: [{ id: 'wr1', created_at: daysAgo(0) }],
  });
  assert.equal(items[0].severity, 'soon');
});

test('a request that HAS a quote is not raised', () => {
  assert.deepEqual(attentionItems({
    now: NOW,
    workRequests: [{ id: 'wr1', created_at: daysAgo(9) }],
    quotes: [{ id: 'q1', workRequestId: 'wr1', totalCost: 100,
      paymentSchedule: [{ id: 'd1', amount: 100 }] }],
  }), []);
});

test('nor one that was declined or finished', () => {
  for (const status of ['cancelled', 'declined', 'rejected', 'complete', 'completed']) {
    assert.deepEqual(
      attentionItems({ now: NOW, workRequests: [{ id: 'wr1', status, created_at: daysAgo(9) }] }),
      [], status,
    );
  }
});

test('snake_case and camelCase work request ids both match a quote', () => {
  assert.deepEqual(attentionItems({
    now: NOW,
    workRequests: [{ id: 'wr1', created_at: daysAgo(9) }],
    quotes: [{ id: 'q1', work_request_id: 'wr1', totalCost: 100,
      paymentSchedule: [{ id: 'd1', amount: 100 }] }],
  }), []);
});

/* ── invoices raised and never sent ──────────────────────────────────────── */

test('a draft invoice older than a day is raised, with its value', () => {
  const items = attentionItems({
    now: NOW,
    invoices: [
      { id: 'i1', status: 'draft', total_amount: 10149.9, createdAt: daysAgo(10) },
      { id: 'i2', status: 'draft', total_amount: 40626.26, createdAt: daysAgo(5) },
    ],
  });
  const drafts = items.find((i) => i.kind === 'invoices-draft')!;
  assert.equal(drafts.count, 2);
  assert.equal(drafts.amount, 50776.16);
  assert.equal(drafts.severity, 'soon', 'unsent is not the same as unrecorded money');
});

test("one raised today is work in progress, not a forgotten invoice", () => {
  assert.deepEqual(attentionItems({
    now: NOW,
    invoices: [{ id: 'i1', status: 'draft', total_amount: 500, createdAt: daysAgo(0) }],
  }), []);
});

/* ── ordering and the blink ──────────────────────────────────────────────── */

test('URGENT COMES FIRST, and a tie breaks on how much is waiting', () => {
  const items = attentionItems({
    now: NOW,
    invoices: [{ id: 'i1', status: 'draft', total_amount: 1, createdAt: daysAgo(3) }],
    payments: [{ id: 'p1', status: 'processing', amount: 1, createdAt: daysAgo(1) }],
    mail: { canSend: false, summary: 'Not verified.' },
    workRequests: [{ id: 'wr1', created_at: daysAgo(4) }, { id: 'wr2', created_at: daysAgo(4) }],
  });
  const urgent = items.filter((i) => i.severity === 'urgent');
  assert.equal(items.slice(0, urgent.length).every((i) => i.severity === 'urgent'), true);
  assert.equal(items[items.length - 1].kind, 'invoices-draft', 'the soonest-but-smallest is last');
  // Two unquoted requests outrank one stuck payment on a severity tie.
  assert.ok(
    urgent.findIndex((i) => i.kind === 'work-requests-unquoted')
    < urgent.findIndex((i) => i.kind === 'invoices-draft') + urgent.length,
  );
});

test('only urgent items should make it blink', () => {
  const soonOnly = attentionItems({
    now: NOW,
    invoices: [{ id: 'i1', status: 'draft', total_amount: 100, createdAt: daysAgo(3) }],
  });
  assert.equal(needsAttention(soonOnly), true, 'it is still worth showing');
  assert.equal(hasUrgent(soonOnly), false, 'but not worth flashing at somebody');
});

test('every item names somewhere to go and carries a real count', () => {
  const items = attentionItems({
    now: NOW,
    payments: [{ id: 'p1', status: 'pending_confirmation', amount: 10, createdAt: daysAgo(2) }],
    mail: { canSend: false, summary: 'Not verified.' },
    invoices: [{ id: 'i1', status: 'draft', total_amount: 10, createdAt: daysAgo(2) }],
    workRequests: [{ id: 'wr1', created_at: daysAgo(2) }],
    quotes: [{ id: 'q1', totalCost: 100, paymentSchedule: [{ id: 'd1', amount: 90 }] }],
  });
  assert.equal(items.length, 5, 'all five kinds fire');
  for (const item of items) {
    assert.ok(item.count >= 1, item.kind);
    assert.ok(item.title.length > 10, item.kind);
    assert.ok(item.route, `${item.kind} has nowhere to go`);
  }
});

test('rubbish in the record lists is skipped rather than counted', () => {
  const items = attentionItems({
    now: NOW,
    payments: [null, undefined, {}, { status: 'processing' }] as any,
    invoices: [null, { status: 'draft' }] as any,
    workRequests: [null, {}] as any,
    quotes: [null, {}] as any,
  });
  // Nothing here has an id, so nothing is countable and nothing is claimed.
  assert.deepEqual(items, []);
});

test('A REQUEST THAT KNOWS ITS OWN QUOTE IS NOT UNQUOTED', () => {
  /*
   * Caught by the quiet-day test above. Matching only `quote.workRequestId`
   * means a quote that never recorded it leaves its request looking unquoted
   * for ever — a permanent false alarm, which is exactly how a light stops
   * being read. Pipeline items carry their quote, so the link is checked both
   * ways.
   */
  for (const wr of [
    { id: 'wr1', quoteId: 'q1', created_at: daysAgo(9) },
    { id: 'wr1', quote_id: 'q1', created_at: daysAgo(9) },
    { id: 'wr1', quote: { id: 'q1' }, created_at: daysAgo(9) },
  ]) {
    assert.deepEqual(attentionItems({ now: NOW, workRequests: [wr], quotes: [] }), [],
      JSON.stringify(wr));
  }
});

test('but an empty quote reference does not count as quoted', () => {
  // `Number('')`-style truthiness bugs in another costume: a blank id is not a
  // quote, and treating it as one would hide the alert Eric asked for.
  const items = attentionItems({
    now: NOW,
    workRequests: [{ id: 'wr1', quoteId: '', quote: null, created_at: daysAgo(9) }],
    quotes: [],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'work-requests-unquoted');
});

/* ── accepted an invite, on no roster ────────────────────────────────────── */

/*
 * Eric, 2026-12-01: "codey was sent a invite to employee and he signed in so
 * why did i get notified and his name on my employee list."
 *
 * Every fixture below is the real shape, read out of kv_store_57095a78 the
 * same day. The three employee invites in production were Codey (accepted),
 * Dylan Erb and Joshua Parson (invited, never turned up), and the roster held
 * one row: Eric's own, with an EMPTY email field and `firstName: 'ericerb555'`.
 * That empty email is the whole reason the matching is not a simple ===.
 */
const ACCESS = {
  codey: {
    email: 'codey.parsons@yahoo.com', portalType: 'employee', status: 'active',
    applicantName: 'Codey Parsons',
    applicationId: 'OWNER-INVITE-ce3b74d3-f77e-4310-87e9-aa1ae10fef8a',
  },
  dylan: {
    email: 'erbdylan22@gmail.com', portalType: 'employee', status: 'onboarding',
    applicantName: 'Dylan Erb',
    applicationId: 'OWNER-INVITE-7d6b3cf4-b94f-460a-b98b-a424737ea9de',
  },
  ericSelf: {
    email: 'ericerb555@proton.me', portalType: 'employee', status: 'active',
    applicantName: 'Eric Erb', applicationId: 'OWNER-SELF-employee',
  },
  sherry: {
    email: 'sherry_ducharme@yahoo.com', portalType: 'customer', status: 'active',
    applicantName: 'Sherry Ducharme',
    applicationId: 'OWNER-INVITE-ec85679b-a396-487f-8fa6-1d7008049fc3',
  },
};

/* The one row on the roster, verbatim in the fields that matter. */
const ERIC_ROW = { id: '1a9f3ae4', firstName: 'ericerb555', lastName: '', email: '', status: 'active' };

const rosterItems = (portalAccess, employees) =>
  attentionItems({ portalAccess, employees, payments: [], quotes: [], invoices: [], workRequests: [] })
    .filter((i) => i.kind === 'staff-accepted-not-on-roster');

test('CODEY IS FLAGGED: he accepted, and he is on no roster', () => {
  const items = rosterItems([ACCESS.codey], [ERIC_ROW]);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 1);
  assert.match(items[0].title, /Codey Parsons accepted their invite/);
  /* The real route. 'team' is not one — HREmployeeHub owns hr_employees
     and carries the Add Employee button. A light pointing at a 404 is
     worse than no light. */
  assert.equal(items[0].route, 'hr-employee-hub');
  /* Not urgent. Nobody is losing money this minute — but it does not fix
     itself, which is why it is on the panel at all. */
  assert.equal(items[0].severity, 'soon');
});

test('ERIC IS NOT FLAGGED, and that is the test that matters most', () => {
  /*
   * A light that tells the owner to add himself to his own roster on its
   * first day is a light with tape over it by the second. Two independent
   * things keep him off: his application id is OWNER-SELF-, and his roster
   * row matches on the handle even though its email field is blank.
   */
  assert.deepEqual(rosterItems([ACCESS.ericSelf], [ERIC_ROW]), []);

  /* And even if his access record were ever written as an invite, the
     handle match still finds him. */
  const asInvite = { ...ACCESS.ericSelf, applicationId: 'OWNER-INVITE-96fa70f0' };
  assert.deepEqual(rosterItems([asInvite], [ERIC_ROW]), []);
});

test('somebody who never turned up is not somebody to finish', () => {
  // Dylan was invited to the same portal and is still profile_required.
  assert.deepEqual(rosterItems([ACCESS.dylan], [ERIC_ROW]), []);
});

test('a customer has no roster to be missing from', () => {
  assert.deepEqual(rosterItems([ACCESS.sherry], [ERIC_ROW]), []);
});

test('once he is on the roster the light goes out', () => {
  const withCodey = [
    ERIC_ROW,
    { id: 'x', firstName: 'Codey', lastName: 'Parsons', email: 'codey.parsons@yahoo.com' },
  ];
  assert.deepEqual(rosterItems([ACCESS.codey], withCodey), []);
});

test('matched on the name too, for a row typed in by hand with no email', () => {
  const byName = [ERIC_ROW, { id: 'y', firstName: 'Codey', lastName: 'Parsons', email: '' }];
  assert.deepEqual(rosterItems([ACCESS.codey], byName), []);
});

test('two people waiting reads as two, not as one of them', () => {
  const second = {
    email: 'jneilparsons@gmail.com', portalType: 'employee', status: 'active',
    applicantName: 'Joshua Parson',
    applicationId: 'OWNER-INVITE-90a33f8a-cd4d-476c-be56-cdb74f80a7dc',
  };
  const items = rosterItems([ACCESS.codey, second], [ERIC_ROW]);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 2);
  assert.match(items[0].title, /2 people accepted an invite/);
});

test('no access records, no roster, no crash, nothing said', () => {
  assert.deepEqual(rosterItems(undefined, undefined), []);
  assert.deepEqual(rosterItems([], []), []);
  assert.deepEqual(rosterItems([null, undefined], [null]), []);
});

test('A ROSTER WE COULD NOT READ SAYS NOTHING, which is not the same as empty', () => {
  /*
   * The difference between the two is the difference between a light worth
   * looking at and one with tape over it. An empty roster is a fact: nobody
   * has been added, so Codey needs adding. An absent roster is a failed
   * query, and reporting it as an empty team would tell Eric that everybody
   * he employs has gone missing.
   */
  const empty = attentionItems({
    portalAccess: [ACCESS.codey], employees: [],
    payments: [], quotes: [], invoices: [], workRequests: [],
  });
  assert.equal(empty.filter((i) => i.kind === 'staff-accepted-not-on-roster').length, 1,
    'an empty roster is a fact and Codey is not on it');

  const couldNotRead = attentionItems({
    portalAccess: [ACCESS.codey], employees: undefined,
    payments: [], quotes: [], invoices: [], workRequests: [],
  });
  assert.deepEqual(couldNotRead.filter((i) => i.kind === 'staff-accepted-not-on-roster'), [],
    'absent means we could not ask, so nothing is claimed');
});

/* ── working at a rate of nothing ────────────────────────────────────────── */

/*
 * Eric, 2026-12-02: "fix the pay rate thing put him at 30 an hour."
 *
 * Codey Parsons accepted his invite, got a timesheet record, and that record
 * carried `payRate: null` — read out of production the same day. Payroll is
 * `grossPay = totalHours * (emp.payRate || 0)`, so a full week would have been
 * worth nothing, and the only sign was one log line at first punch.
 */
const rateItems = (timesheets) =>
  attentionItems({ timesheets, payments: [], quotes: [], invoices: [], workRequests: [] })
    .filter((i) => i.kind === 'employee-no-pay-rate');

test('CLOCKING TIME WITH NO RATE IS URGENT', () => {
  const items = rateItems([{
    id: 'c5f254de', name: 'Codey Parsons', email: 'codey.parsons@yahoo.com',
    payRate: null, status: 'clocked-in',
  }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].severity, 'urgent',
    'it gets worse while nobody looks, unlike the rest of this panel');
  assert.match(items[0].title, /Codey Parsons is clocking time with no pay rate/);
  assert.equal(items[0].route, 'hr-employee-hub');
});

test('null, absent, zero and blank all mean nobody has set one', () => {
  /* "Absent is not zero" in the direction that costs somebody their wages. */
  for (const payRate of [null, undefined, 0, '', '0', 'abc', -5]) {
    const items = rateItems([{ id: 'e1', name: 'Someone', payRate, hoursWeek: 8 }]);
    assert.equal(items.length, 1, JSON.stringify(payRate));
  }
});

test('a real rate says nothing — including Eric at 100', () => {
  assert.deepEqual(rateItems([{ id: '1a9f3ae4', name: 'ericerb555', payRate: 100, hoursWeek: 169.17, status: 'clocked-out' }]), []);
  assert.deepEqual(rateItems([{ id: 'e', name: 'Codey Parsons', payRate: 30, status: 'clocked-in', hoursWeek: 8 }]), [],
    'and nothing once he is set to 30');
  assert.deepEqual(rateItems([{ id: 'e', name: 'X', payRate: '30', hoursWeek: 8 }]), [],
    'a rate stored as text is still a rate');
});

test('A BRAND-NEW RECORD WITH NO HOURS IS NOT YET A PROBLEM', () => {
  /*
   * The panel is only worth looking at because a quiet day is silent. A light
   * that fires the moment somebody is created is one that gets ignored by the
   * time it matters — and nothing is lost before the first punch.
   */
  assert.deepEqual(rateItems([{ id: 'new', name: 'Fresh Start', payRate: null, status: 'clocked-out' }]), []);
});

test('any evidence of work is enough: a punch, hours today, or hours this week', () => {
  for (const working of [{ status: 'clocked-in' }, { hoursWeek: 8 }, { hoursToday: 1.5 }, { lastPunch: '2026-12-01T12:00:00Z' }]) {
    assert.equal(rateItems([{ id: 'e', name: 'Someone', payRate: null, ...working }]).length, 1,
      JSON.stringify(working));
  }
});

test('two people unpaid reads as two', () => {
  const items = rateItems([
    { id: 'a', name: 'One', payRate: null, status: 'clocked-in' },
    { id: 'b', name: 'Two', payRate: 0, hoursWeek: 4 },
    { id: 'c', name: 'Paid', payRate: 30, hoursWeek: 40 },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 2);
  assert.match(items[0].title, /2 people are clocking time with no pay rate/);
});

test('rubbish in the timesheet list is skipped, and absent says nothing', () => {
  assert.deepEqual(rateItems([null, undefined, {}, { payRate: null }, "junk"]), [],
    'a record with no id is not somebody');
  assert.deepEqual(rateItems(undefined), []);
  assert.deepEqual(rateItems([]), []);
});

/* ── a junk estimate asking to be confirmed ──────────────────────────────── */

/*
 * Eric, 2026-12-02, looking at the junk activity: "why am i not getting the
 * requests?" Because asking for confirmation wrote an alert and sent an email
 * and nothing else -- workRequestId was null on all eight estimates in
 * production, so four requests sat unread since 14 November.
 */
const NOW_EST = new Date("2026-12-02T23:00:00.000Z");
const estItems = (estimates) =>
  attentionItems({ estimates, payments: [], quotes: [], invoices: [], workRequests: [], now: NOW_EST })
    .filter((i) => i.kind === 'estimates-awaiting-confirmation');

test('A REQUEST NOBODY ANSWERED IS RAISED', () => {
  const items = estItems([{
    id: 'est_1', status: 'confirmation-requested',
    confirmationRequestedAt: '2026-11-20T01:15:29.017Z',
  }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 1);
  assert.equal(items[0].severity, 'urgent', 'twelve days is not a soon');
  assert.match(items[0].title, /1 junk estimate asked us to confirm a price/);
  assert.match(String(items[0].detail), /waited 12 days/);
  /*
   * The REQUESTS, not the pricer. Eric: "when i click it it brings me to the
   * pricer it self? it should bring me to veiw the requests?" The pricer makes
   * a price; JunkPricerActivityPanel lists what people have asked for, and it
   * lives in the owner dashboard's Junk & Demo Rates tab.
   */
  assert.equal(items[0].route, 'admin-dashboard?tab=trash-rates');
});

test('ONE THAT OPENED A JOB DROPS OFF — the rule clears itself', () => {
  /*
   * This is what makes the item worth having rather than a permanent badge:
   * the moment a request converts it gains a workRequestId, leaves here, and
   * the work request takes over through 'work-requests-unquoted'.
   */
  assert.deepEqual(estItems([{
    id: 'est_1', status: 'confirmation-requested',
    confirmationRequestedAt: '2026-11-20T01:15:29.017Z',
    workRequestId: 'wr_123',
  }]), []);
});

test('today reads as soon, not urgent', () => {
  const items = estItems([{
    id: 'est_1', status: 'confirmation-requested',
    confirmationRequestedAt: '2026-12-02T09:00:00.000Z',
  }]);
  assert.equal(items[0].severity, 'soon');
  assert.match(String(items[0].detail), /Came in today/);
});

test('an estimate nobody asked us to confirm is not a request', () => {
  for (const status of ['priced', 'needs-visit', 'expired', 'closed', '']) {
    assert.deepEqual(estItems([{ id: 'e', status }]), [], status || '(blank)');
  }
});

test('the age falls back to createdAt when nobody stamped the ask', () => {
  const items = estItems([{
    id: 'est_1', status: 'confirmation-requested', createdAt: '2026-11-30T01:00:00.000Z',
  }]);
  assert.match(String(items[0].detail), /waited 2 days/);
});

test('four of them reads as four, which is what Eric actually has', () => {
  const four = [1, 2, 3, 4].map((n) => ({
    id: `est_${n}`,
    status: 'confirmation-requested',
    confirmationRequestedAt: '2026-11-14T17:24:18.856Z',
  }));
  const items = estItems(four);
  assert.equal(items[0].count, 4);
  assert.match(items[0].title, /4 junk estimates asked us to confirm/);
  assert.match(String(items[0].detail), /waited 18 days/);
});

test('rubbish and absence say nothing', () => {
  assert.deepEqual(estItems(undefined), []);
  assert.deepEqual(estItems([]), []);
  assert.deepEqual(estItems([null, undefined, {}, 'junk', { status: 'confirmation-requested' }]), [],
    'a record with no id is not a request');
});

/* ── scheduled work that has stopped working ──────────────────────────────── */

/*
 * Eric, 2026-12-06: "dont we have a ai assistant looking over this?" — after
 * the Phoenix Exchange compiler had failed roughly 1,400 times over several
 * weeks with nothing saying so.
 *
 * There WAS a watcher, for AI agents, and it worked. It just had to be asked,
 * from a chat screen that had not been opened since 19 November. So these
 * tests are mostly about the two ways this light could be useless: staying
 * quiet when something is broken, and crying wolf about the ten jobs that have
 * not been converted to report yet.
 */

const sched = (jobs: Array<Record<string, unknown>>) => ({
  windowHours: 72,
  failing: jobs.filter((j) => j.health === 'failing').map((j) => j.job as string),
  silent: jobs.filter((j) => j.health === 'silent').map((j) => j.job as string),
  neverRun: jobs.filter((j) => j.health === 'never-run').map((j) => j.job as string),
  unmonitored: jobs.filter((j) => j.health === 'unmonitored').map((j) => j.job as string),
  notYetDue: jobs.filter((j) => j.health === 'not-yet-due').map((j) => j.job as string),
  undeclared: [],
  jobs: jobs.map((j) => ({
    job: 'a-job', label: 'A job', schedule: '7 * * * *', staleAfterHours: 3,
    owner: 'platform', evidence: null, state: 'live', writesLedger: true,
    runs: 1, failures: 0, lastRun: null, lastSuccess: null,
    consecutiveFailures: 0, hoursSinceSuccess: null, health: 'ok',
    ...j,
  })),
}) as any;

test('a job running and not succeeding reaches the owner without being asked', () => {
  const items = attentionItems({
    now: NOW,
    schedules: sched([{
      job: 'exchange-upkeep', label: 'Compile the next Phoenix Exchange town',
      health: 'failing', consecutiveFailures: 60, hoursSinceSuccess: null, runs: 60, failures: 60,
    }]),
  });

  assert.deepEqual(kinds(items), ['scheduled-jobs-not-working']);
  const it = items[0];
  assert.equal(it.severity, 'urgent');
  assert.equal(it.count, 1);
  /* The job must be NAMED. "Some jobs are unhealthy" is a line people dismiss. */
  assert.match(String(it.detail), /Compile the next Phoenix Exchange town/);
  assert.match(String(it.detail), /60 times in a row/);
  assert.match(String(it.detail), /never succeeded/);
  /* And it must say that the obvious place to check disagrees, because it does
     and it is wrong — somebody finding green in pg_cron would otherwise
     conclude this light was broken. */
  assert.match(String(it.detail), /pg_cron/);
});

test('ten jobs that do not report yet raise nothing at all', () => {
  /* THE TEST THAT KEEPS THE LIGHT WORTH LOOKING AT. On the day this shipped
     one job of eleven wrote the ledger. If the other ten counted as faults,
     the feed's first act would have been ten wrong alarms. */
  const items = attentionItems({
    now: NOW,
    schedules: sched([
      { job: 'on-call-escalation', health: 'unmonitored', writesLedger: false, runs: 0 },
      { job: 'store-watchdog', health: 'unmonitored', writesLedger: false, runs: 0 },
      { job: 'autopilot-tick', health: 'unmonitored', writesLedger: false, runs: 0 },
    ]),
  });
  assert.deepEqual(items, []);
});

test('a paused or healthy schedule is silent', () => {
  assert.deepEqual(
    attentionItems({ now: NOW, schedules: sched([
      { job: 'payments-reconcile-tick', health: 'ok' },
      { job: 'old-thing', health: 'paused' },
    ]) }),
    [],
  );
});

test('a job that has stopped running is told apart from one that is failing', () => {
  /* Different faults, different sentences: a broken dependency versus a
     schedule that has stopped. The detail has to send him to the right one. */
  const items = attentionItems({
    now: NOW,
    schedules: sched([{
      job: 'storage-backup-nightly', label: 'Nightly storage backup',
      schedule: '23 7 * * *', health: 'silent', hoursSinceSuccess: 50,
    }]),
  });
  assert.equal(items[0].severity, 'urgent');
  assert.match(String(items[0].detail), /stopped running altogether/);
  assert.match(String(items[0].detail), /23 7 \* \* \*/);
});

test('a converted job that has never reported is soon, not urgent', () => {
  /* The likeliest cause is that the server carrying the ledger write has not
     been deployed yet. That is a thing to check, not an outage to chase, and
     calling it urgent would make the first deploy of this feature look like a
     production incident. */
  const items = attentionItems({
    now: NOW,
    schedules: sched([{
      job: 'exchange-upkeep', label: 'Compile the next Phoenix Exchange town',
      health: 'never-run', runs: 0,
    }]),
  });
  assert.equal(items[0].severity, 'soon');
  assert.match(String(items[0].detail), /deployed/);
  assert.equal(hasUrgent(items), false);
});

test('several broken jobs are one item that names the worst', () => {
  /* One subsystem, one line. Eric opens the same place whichever job it is, and
     three lines about the schedule would crowd out the quote nobody has sent. */
  const items = attentionItems({
    now: NOW,
    schedules: sched([
      { job: 'a', label: 'Never reported', health: 'never-run', runs: 0 },
      { job: 'b', label: 'Stopped running', health: 'silent', hoursSinceSuccess: 40 },
      { job: 'c', label: 'Failing hourly', health: 'failing', consecutiveFailures: 9, hoursSinceSuccess: 12 },
    ]),
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].count, 3);
  /* `failing` is named, not whichever happened to be first in the array. */
  assert.match(String(items[0].detail), /Failing hourly/);
  assert.match(String(items[0].detail), /9 times in a row/);
  assert.match(String(items[0].detail), /has not succeeded in 12 hours/);
  assert.match(String(items[0].detail), /2 others too/);
  assert.match(items[0].title, /3 scheduled jobs are not doing their work/);
});

test('a ledger we could not read claims nothing', () => {
  /* Same convention as `mail`: a question we could not ask is not bad news.
     An empty array would mean "no job has run", which on one timed-out query
     would raise an alarm about the entire schedule. */
  assert.deepEqual(attentionItems({ now: NOW, schedules: null }), []);
  assert.deepEqual(attentionItems({ now: NOW }), []);
});

test('a job waiting for its first scheduled run raises nothing', () => {
  /* The state on the afternoon the ledger went live: the per-minute job was
     reporting, the nightly ones had not had the chance. Reported as faults
     they advised checking a deploy that had plainly worked. */
  assert.deepEqual(
    attentionItems({ now: NOW, schedules: sched([
      { job: 'on-call-escalation', health: 'ok' },
      { job: 'storage-backup-nightly', health: 'not-yet-due' },
      { job: 'compliance-expiry-reminders', health: 'not-yet-due' },
    ]) }),
    [],
  );
});
