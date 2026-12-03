/**
 * Just checked, or checked and submitted.
 *
 * Eric, 2026-12-02: "can we please mork in the activity pricer traker if some
 * one checked and submitted or just checked". The tracker counted both and
 * distinguished neither per row, so every line looked alike.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pricerOutcome, outcomeLabel, outcomeBadge, outcomeTotals, askedShare,
} from '../supabase/functions/server/pricerOutcome.ts';

test('SOMEBODY WHO ONLY LOOKED IS "checked"', () => {
  assert.equal(pricerOutcome({ id: 'e', status: 'priced' }), 'checked');
  assert.equal(pricerOutcome({ id: 'e' }), 'checked');
  assert.equal(outcomeLabel('checked'), 'Just checked');
  assert.equal(outcomeBadge('checked'), 'Looked');
});

test('SOMEBODY WHO ASKED IS "submitted"', () => {
  assert.equal(pricerOutcome({ confirmationRequestedAt: '2026-11-20T01:15:29.017Z' }), 'submitted');
  assert.equal(outcomeLabel('submitted'), 'Checked and submitted');
  assert.equal(outcomeBadge('submitted'), 'Submitted');
});

test('the status counts as well as the stamp', () => {
  /*
   * A record claimed or converted by a later step carries the status without
   * necessarily carrying the timestamp, and a request that reached the office
   * must not read as a browser who wandered off.
   */
  assert.equal(pricerOutcome({ status: 'confirmation-requested' }), 'submitted');
});

test('THE FURTHEST POINT WINS', () => {
  /*
   * An estimate that was priced, requested and then booked is all three, and
   * calling it "checked" would be true and useless.
   */
  const booked = {
    status: 'confirmation-requested',
    confirmationRequestedAt: '2026-11-20T01:15:29.017Z',
    scheduledFor: { date: '2026-12-05' },
  };
  assert.equal(pricerOutcome(booked), 'scheduled');
  assert.equal(outcomeLabel('scheduled'), 'Booked in');
});

test('an empty scheduled date is not a booking', () => {
  assert.equal(pricerOutcome({ scheduledFor: { date: '' } }), 'checked');
  assert.equal(pricerOutcome({ scheduledFor: {} }), 'checked');
  assert.equal(pricerOutcome({ scheduledFor: null }), 'checked');
});

test('rubbish is read as having only looked, not as a crash', () => {
  for (const v of [null, undefined, '', 0, 'nope', []]) {
    assert.equal(pricerOutcome(v as any), 'checked', JSON.stringify(v));
  }
});

/* ── the split, which has to add up ─────────────────────────────────────── */

test("THE THREE COUNTS ADD UP TO THE NUMBER OF PRICES GIVEN", () => {
  /*
   * Unlike the existing `confirmationRequested` total, which counts a booked
   * job as a request too. Both exist because they answer different questions;
   * this one has to sum.
   */
  const rows = [
    { id: 'a' },
    { id: 'b', status: 'priced' },
    { id: 'c', confirmationRequestedAt: 'T' },
    { id: 'd', status: 'confirmation-requested' },
    { id: 'e', confirmationRequestedAt: 'T', scheduledFor: { date: '2026-12-05' } },
  ];
  const totals = outcomeTotals(rows);
  assert.deepEqual(totals, { checked: 2, submitted: 2, scheduled: 1 });
  assert.equal(totals.checked + totals.submitted + totals.scheduled, rows.length);
});

test('rubbish in the list is skipped rather than counted as a look', () => {
  const totals = outcomeTotals([null, undefined, 'junk', 42, { id: 'a' }]);
  assert.deepEqual(totals, { checked: 1, submitted: 0, scheduled: 0 });
  assert.deepEqual(outcomeTotals(null), { checked: 0, submitted: 0, scheduled: 0 });
});

/* ── the share Eric is actually looking for ─────────────────────────────── */

test('the asked share counts a booking as an ask, and then some', () => {
  assert.equal(askedShare({ checked: 8, submitted: 1, scheduled: 1 }), 20);
  assert.equal(askedShare({ checked: 1, submitted: 1, scheduled: 0 }), 50);
  assert.equal(askedShare({ checked: 0, submitted: 2, scheduled: 0 }), 100);
});

test('AN EMPTY WEEK IS NOT A 0% CONVERSION RATE', () => {
  /* "0% of nobody" reads as failing rather than as quiet, which is the same
     mistake the needs-you panel avoids by staying silent. */
  assert.equal(askedShare({ checked: 0, submitted: 0, scheduled: 0 }), null);
});

test("Eric's real eight, as they stand", () => {
  /*
   * Production, 2026-12-02: six priced under his own email and two anonymous,
   * four of the eight with a confirmation request and none booked.
   */
  const rows = [
    { id: '1', status: 'confirmation-requested', confirmationRequestedAt: 'T' },
    { id: '2', status: 'confirmation-requested', confirmationRequestedAt: 'T' },
    { id: '3', status: 'confirmation-requested', confirmationRequestedAt: 'T' },
    { id: '4', status: 'confirmation-requested', confirmationRequestedAt: 'T' },
    { id: '5', status: 'needs-visit' },
    { id: '6', status: 'needs-visit' },
    { id: '7', status: 'needs-visit' },
    { id: '8', status: 'needs-visit' },
  ];
  assert.deepEqual(outcomeTotals(rows), { checked: 4, submitted: 4, scheduled: 0 });
  assert.equal(askedShare(outcomeTotals(rows)), 50);
});
