/**
 * ONE LICENSEE PER TOWN PER TRADE.
 *
 * Eric, 2026-12-20, asked how many buyers a patch can hold: **"one licensee per
 * town per trade"** — after deciding what a buyer gets at all, which is *"only
 * use to the app they are approved to"*.
 *
 * Two keys rather than one, and the tests are mostly about why. A town alone
 * sells Salem once and locks out every trade but the first. A trade alone sells
 * "roofing" across New Hampshire to whoever asked first. Together they make a
 * grid with one holder per cell, and most of the ways this goes wrong are ways
 * of accidentally holding more of the grid than was sold.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cellKey, normaliseCells, isLive, conflictingCells, mayApprove, coversJob, licenceForJob,
  type TerritoryLicence,
} from '../supabase/functions/server/territoryLicence.ts';

const NOW = '2026-12-20T12:00:00.000Z';

const licence = (over: Partial<TerritoryLicence> = {}): TerritoryLicence => ({
  id: 'lic_1',
  accountId: 'acct_a',
  companyId: 'co_a',
  cells: [{ territorySlug: 'salem', categoryId: 'roofing' }],
  state: 'active',
  from: '2026-12-01T00:00:00.000Z',
  until: null,
  ...over,
});

/* ── the cell ────────────────────────────────────────────────────────────── */

test('a cell is a town AND a trade, and case is not part of either', () => {
  assert.equal(cellKey({ territorySlug: 'Salem', categoryId: 'Roofing' }), 'salem::roofing');
  assert.equal(
    cellKey({ territorySlug: 'salem', categoryId: 'roofing' }),
    cellKey({ territorySlug: ' SALEM ', categoryId: ' roofing ' }),
  );
});

test('half a cell is not a cell', () => {
  /* A licence naming a town and no trade IS the "sold Salem once and locked out
     every other trade" mistake, written as data instead of as a decision. */
  const cells = normaliseCells([
    { territorySlug: 'salem' },
    { categoryId: 'roofing' },
    { territorySlug: 'salem', categoryId: 'roofing' },
    { territorySlug: '', categoryId: '' },
    null,
    'salem',
  ]);
  assert.deepEqual(cells, [{ territorySlug: 'salem', categoryId: 'roofing' }]);
});

test('the same cell twice is one cell', () => {
  const cells = normaliseCells([
    { territorySlug: 'salem', categoryId: 'roofing' },
    { territorySlug: 'SALEM', categoryId: 'ROOFING' },
    { territorySlug: 'salem', categoryId: 'decks' },
  ]);
  assert.equal(cells.length, 2);
});

/* ── live, which is not the same as written down ─────────────────────────── */

test('only an approved, in-date licence is live', () => {
  assert.equal(isLive(licence(), NOW), true);
  /* An application made is not an approval given. */
  assert.equal(isLive(licence({ state: 'pending' }), NOW), false);
  assert.equal(isLive(licence({ state: 'lapsed' }), NOW), false);
  assert.equal(isLive(licence({ state: 'revoked' }), NOW), false);
  /* Dates go wrong separately from state: a failed renewal leaves `active`
     with a past `until`, and an approval dated ahead is `active` too early. */
  assert.equal(isLive(licence({ until: '2026-12-19T00:00:00.000Z' }), NOW), false);
  assert.equal(isLive(licence({ from: '2027-01-01T00:00:00.000Z' }), NOW), false);
  assert.equal(isLive(null, NOW), false);
});

/* ── the rule itself ─────────────────────────────────────────────────────── */

test('the same trade in the same town is taken', () => {
  const taken = conflictingCells(
    [{ territorySlug: 'salem', categoryId: 'roofing' }],
    [licence()],
    NOW,
  );
  assert.deepEqual(taken, [{ territorySlug: 'salem', categoryId: 'roofing' }]);
});

test('a different trade in the same town is free, and the same trade in another town is free', () => {
  /* This is the whole reason it is two keys. */
  assert.deepEqual(
    conflictingCells([{ territorySlug: 'salem', categoryId: 'decks' }], [licence()], NOW),
    [],
  );
  assert.deepEqual(
    conflictingCells([{ territorySlug: 'pelham', categoryId: 'roofing' }], [licence()], NOW),
    [],
  );
});

test('a lapsed licence does not keep a town off the market', () => {
  assert.deepEqual(
    conflictingCells(
      [{ territorySlug: 'salem', categoryId: 'roofing' }],
      [licence({ state: 'lapsed' }), licence({ id: 'lic_2', until: '2026-01-01T00:00:00.000Z' })],
      NOW,
    ),
    [],
  );
});

test('a holder does not conflict with themselves', () => {
  /* Renewing, or adding a second trade, must not trip over their own grant. */
  const existing = [licence()];
  assert.deepEqual(
    conflictingCells(
      [{ territorySlug: 'salem', categoryId: 'roofing' }, { territorySlug: 'salem', categoryId: 'decks' }],
      existing, NOW, 'acct_a',
    ),
    [],
  );
  /* But somebody else still conflicts on the held cell only. */
  const other = conflictingCells(
    [{ territorySlug: 'salem', categoryId: 'roofing' }, { territorySlug: 'salem', categoryId: 'decks' }],
    existing, NOW, 'acct_b',
  );
  assert.deepEqual(other, [{ territorySlug: 'salem', categoryId: 'roofing' }]);
});

test('an approval says which cells are taken, not just no', () => {
  /* "Salem roofing is taken, Salem decks is free" is a sale. "Refused" is not. */
  const verdict = mayApprove(
    [{ territorySlug: 'salem', categoryId: 'roofing' }, { territorySlug: 'salem', categoryId: 'decks' }],
    [licence()], NOW, 'acct_b',
  );
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.taken, [{ territorySlug: 'salem', categoryId: 'roofing' }]);

  const clean = mayApprove([{ territorySlug: 'pelham', categoryId: 'roofing' }], [licence()], NOW, 'acct_b');
  assert.deepEqual(clean, { ok: true, taken: [] });

  /* Nothing asked for is not an approval. */
  assert.equal(mayApprove([], [licence()], NOW).ok, false);
});

/* ── routing a job ───────────────────────────────────────────────────────── */

test('a licence covers the trade it holds and the leaf under it', () => {
  /* The Exchange's own parent rule: holding `roofing` covers `roof-repair`.
     Two answers to "does this count as roofing" is how a job reaches somebody
     who cannot do it. */
  assert.equal(coversJob(licence(), { territorySlug: 'salem', categoryId: 'roofing' }, NOW), true);
  assert.equal(
    coversJob(licence(), { territorySlug: 'salem', categoryId: 'roof-repair', parentCategoryId: 'roofing' }, NOW),
    true,
  );
  /* And not the other way round: holding the leaf is not holding the trade. */
  assert.equal(
    coversJob(licence({ cells: [{ territorySlug: 'salem', categoryId: 'roof-repair' }] }),
      { territorySlug: 'salem', categoryId: 'roofing' }, NOW),
    false,
  );
});

test('a job with no town or no trade is covered by nobody', () => {
  /* Unknown is not everywhere — the same rule `exchangeCoverage` states as
     "no coordinates means no match". */
  assert.equal(coversJob(licence(), { categoryId: 'roofing' }, NOW), false);
  assert.equal(coversJob(licence(), { territorySlug: 'salem' }, NOW), false);
  assert.equal(coversJob(licence(), {}, NOW), false);
});

test('one holder answers, and two is a refusal rather than a choice', () => {
  const job = { territorySlug: 'salem', categoryId: 'roofing' };
  const one = licenceForJob([licence(), licence({ id: 'lic_x', cells: [{ territorySlug: 'pelham', categoryId: 'roofing' }] })], job, NOW);
  assert.equal(one.licence?.id, 'lic_1');
  assert.deepEqual(one.ambiguous, []);

  /* Nobody holds it: that is a silence, not an error. */
  assert.deepEqual(licenceForJob([licence()], { territorySlug: 'derry', categoryId: 'roofing' }, NOW),
    { licence: null, ambiguous: [] });

  /*
   * Two holders means the grid is broken upstream. Handing the job to one of
   * two people who both believe they own that trade in that town is worse than
   * handing it to neither.
   */
  const clash = licenceForJob([licence(), licence({ id: 'lic_2', accountId: 'acct_b' })], job, NOW);
  assert.equal(clash.licence, null);
  assert.deepEqual(clash.ambiguous.map((l) => l.id), ['lic_1', 'lic_2']);
});
