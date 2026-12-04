/**
 * Deleting a quote, including the ones it used to refuse.
 *
 * Eric: "i should be able to delete any quote with a fail safe of two
 * confirmations."
 *
 * The two confirmations live in the editor. The part worth testing is the
 * one underneath them: a signed quote, or a quote a contract was built from,
 * can only go if the caller NAMES what it is overriding.
 *
 * THE DISTINCTION THESE TESTS EXIST TO PROTECT is between a confirmation and
 * an acknowledgement. A confirmation asks "are you sure" and people click
 * through it — that is what confirmations are for and why a third one would
 * buy nothing. An acknowledgement makes the caller send back the specific
 * word, and the server checks it. So the test that matters most is the
 * negative one: that a caller which did not say "signed" cannot delete a
 * signed quote, however many times it asks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSigned,
  contractFor,
  deletionBlockers,
  acknowledgementsFrom,
  unacknowledged,
  deletionTombstone,
  pipelineRowsWithoutQuote,
  pipelineRowsToRemove,
} from '../supabase/functions/server/quoteDeletion.ts';

const draft = { id: 'q1', status: 'draft', totalCost: 4000 };
const signed = { ...draft, signature: { signedAt: '2026-11-01T10:00:00.000Z', decision: 'approved' } };
const contracts = [{ id: 'c1', title: 'Kitchen contract', quoteId: 'q1' }];

/* ── what counts as dangerous ────────────────────────────────────────────── */

test('a signed quote is recognised however the signature was recorded', () => {
  assert.equal(isSigned(signed), true);
  assert.equal(isSigned({ signature: { decision: 'approved' } }), true);
  assert.equal(isSigned({ signature: { decision: 'DECLINED' } }), true, 'a decline is a decision too');
  assert.equal(isSigned({ signature: { decision: 'pending' } }), false);
  assert.equal(isSigned(draft), false);
  assert.equal(isSigned(null), false);
});

test('a contract is matched to its quote and to no other', () => {
  assert.equal(contractFor('q1', contracts)?.id, 'c1');
  assert.equal(contractFor('q2', contracts), null);
  assert.equal(contractFor('', contracts), null);
  assert.equal(contractFor('q1', []), null);
  assert.equal(contractFor('q1', null as any), null);
});

test('an ordinary draft blocks nothing — the two clicks are the whole failsafe', () => {
  assert.deepEqual(deletionBlockers(draft, 'q1', []), []);
});

test('signed and contracted are reported together, each by name', () => {
  const blockers = deletionBlockers(signed, 'q1', contracts);
  assert.deepEqual(blockers.map((b) => b.reason), ['signed', 'has_contract']);
  // Each has to say something a person can act on, not just a code.
  for (const b of blockers) assert.ok(b.detail.length > 40, b.reason);
  assert.match(blockers[1].detail, /Kitchen contract/);
});

/* ── the acknowledgement, which is the actual failsafe ───────────────────── */

test('a caller that names nothing cannot delete a signed quote', () => {
  const blockers = deletionBlockers(signed, 'q1', []);
  assert.equal(unacknowledged(blockers, []).length, 1);
  assert.equal(unacknowledged(blockers, new Set()).length, 1);
});

test('naming it lets it through', () => {
  const blockers = deletionBlockers(signed, 'q1', []);
  assert.deepEqual(unacknowledged(blockers, ['signed']), []);
});

/**
 * Half an answer is not an answer. Acknowledging the signature does not
 * also dispose of the contract — each has to be said.
 */
test('each blocker has to be named separately', () => {
  const blockers = deletionBlockers(signed, 'q1', contracts);
  assert.deepEqual(unacknowledged(blockers, ['signed']).map((b) => b.reason), ['has_contract']);
  assert.deepEqual(unacknowledged(blockers, ['has_contract']).map((b) => b.reason), ['signed']);
  assert.deepEqual(unacknowledged(blockers, ['signed', 'has_contract']), []);
});

/**
 * A caller cannot widen its own permission by inventing a reason. This is
 * why the server checks names rather than a boolean — `confirmed: true`
 * would have been satisfied by any client that felt like sending it.
 */
test('a blanket or invented acknowledgement buys nothing', () => {
  const blockers = deletionBlockers(signed, 'q1', contracts);
  for (const attempt of [['*'], ['all'], ['yes'], ['true'], ['SIGNED'], ['']]) {
    assert.equal(unacknowledged(blockers, attempt).length, 2, JSON.stringify(attempt));
  }
});

test('acknowledgements are read from a body or a query string', () => {
  assert.deepEqual([...acknowledgementsFrom({ acknowledge: ['signed'] }, undefined)], ['signed']);
  assert.deepEqual([...acknowledgementsFrom({}, 'signed,has_contract')], ['signed', 'has_contract']);
  // Both at once, de-duplicated, whitespace tolerated.
  assert.deepEqual(
    [...acknowledgementsFrom({ acknowledge: [' signed '] }, 'signed, has_contract')].sort(),
    ['has_contract', 'signed'],
  );
});

test('junk input yields no acknowledgements rather than throwing', () => {
  for (const body of [null, undefined, 'nope', { acknowledge: 'signed' }, { acknowledge: null }]) {
    assert.doesNotThrow(() => acknowledgementsFrom(body as any, undefined));
  }
  assert.equal(acknowledgementsFrom({ acknowledge: 'signed' } as any, undefined).size, 0,
    'a bare string is not a list and must not be read as one');
});

/* ── the record left behind ──────────────────────────────────────────────── */

/**
 * "Who deleted the signed quote, and when?" is a question with a bad answer
 * if nothing wrote it down — and it gets read by a buyer's counsel rather
 * than by us.
 */
test('the tombstone records who, what, and what they accepted', () => {
  const stone = deletionTombstone(
    { ...signed, quoteNumber: 'Q-2026-9', customerEmail: 'a@b.test', customerName: 'A Customer' },
    'q1',
    {
      deletedBy: 'eric@blackphoenixbuilds.com',
      acknowledged: ['signed'],
      blockers: deletionBlockers(signed, 'q1', []),
      now: '2026-11-06T12:00:00.000Z',
    },
  );

  assert.equal(stone.quoteId, 'q1');
  assert.equal(stone.number, 'Q-2026-9');
  assert.equal(stone.customerEmail, 'a@b.test');
  assert.equal(stone.total, 4000);
  assert.equal(stone.signedAt, '2026-11-01T10:00:00.000Z');
  assert.deepEqual(stone.acknowledged, ['signed']);
  assert.deepEqual(stone.blockers, ['signed']);
  assert.equal(stone.deletedBy, 'eric@blackphoenixbuilds.com');
  assert.equal(stone.deletedAt, '2026-11-06T12:00:00.000Z');
});

/** Deleting means deleting. The tombstone is a log line, not a copy. */
test('the tombstone does not keep the document', () => {
  const stone: any = deletionTombstone(
    { ...signed, materials: [{ name: 'Tile', totalCost: 400 }], labor: [{ role: 'Tiler' }], processSteps: [{ title: 'Tiling' }] },
    'q1',
    { deletedBy: 'e@x.test', acknowledged: [], blockers: [] },
  );
  for (const key of ['materials', 'labor', 'processSteps', 'signature', 'additionalCosts']) {
    assert.equal(stone[key], undefined, `${key} should not survive a deletion`);
  }
});

test('the tombstone finds the total wherever the quote kept it', () => {
  const by = (q: any) => deletionTombstone(q, 'q1', { deletedBy: 'e', acknowledged: [], blockers: [] }).total;
  assert.equal(by({ totalCost: 10 }), 10);
  assert.equal(by({ total: 20 }), 20);
  assert.equal(by({ grandTotal: 30 }), 30);
  assert.equal(by({}), 0);
});

/* ── what happens to the pipeline row ────────────────────────────────────── */

const NOW = '2026-12-02T22:00:00.000Z';
const rowFor = (quoteId: string | null, extra: Record<string, unknown> = {}) => ({
  key: `pipeline_wr-${quoteId || 'none'}`,
  row: {
    id: `wr-${quoteId || 'none'}`,
    customerName: 'Sarah',
    stage: 'quote-sent',
    ...(quoteId ? { quote: { id: quoteId, total: 15730.56 } } : {}),
    ...extra,
  },
});

test('the opportunity survives the quote', () => {
  // Eric, on four rows left by four deletions: "denise can be closed out and
  // the other three are open". Deleting a quote kills the price, not the job.
  const [out] = pipelineRowsWithoutQuote([rowFor('qt-1')], 'qt-1', NOW);
  assert.ok(out, 'the row was dropped instead of kept');
  assert.equal(out.row.customerName, 'Sarah', 'the opportunity lost its customer');
  assert.equal(out.row.stage, 'quote-draft', 'the row did not go back to needing a quote');
  assert.equal(out.row.quoteDeletedAt, NOW);
});

test('and the copy the editor reads goes with it', () => {
  // pipeline_<id>.quote is a full copy and it is what the editor opens. Left
  // behind, a deleted quote stays readable on the one screen the office uses.
  const [out] = pipelineRowsWithoutQuote([rowFor('qt-1')], 'qt-1', NOW);
  assert.equal('quote' in out.row, false, 'the deleted quote is still on the row');
});

test('rows about other quotes are left alone', () => {
  const rows = [rowFor('qt-1'), rowFor('qt-2')];
  const out = pipelineRowsWithoutQuote(rows, 'qt-1', NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].key, 'pipeline_wr-qt-1');
});

test('A ROW WITH NO WORK REQUEST IS NOT AN ORPHAN', () => {
  // The obvious rule — delete rows whose wr: is gone — would have destroyed
  // the three Eric called open: they carry no work request and never did.
  // Nothing here reads a work request at all, and that is the point.
  const [out] = pipelineRowsWithoutQuote([rowFor('qt-1')], 'qt-1', NOW);
  assert.ok(out, 'a work-request-less row was treated as rubbish');
});

test('a row with no quote on it is untouched', () => {
  assert.equal(pipelineRowsWithoutQuote([rowFor(null)], 'qt-1', NOW).length, 0);
});

test('ASKED, NOT ASSUMED: the row is only removed when the caller says so', () => {
  // Eric said both, a day apart, and both were right about different
  // deletions: "denise can be closed out and the other three are open", then
  // "when i delete them i expect them to delete". So the default keeps the
  // opportunity and a checkbox on the last confirmation removes it.
  const rows = [rowFor('qt-1'), rowFor('qt-2')];
  assert.deepEqual(pipelineRowsToRemove(rows, 'qt-1'), ['pipeline_wr-qt-1']);
  // and the default is still the one that keeps it
  const kept = pipelineRowsWithoutQuote(rows, 'qt-1', NOW);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].row.stage, 'quote-draft');
});

test('removal names only the rows about that quote', () => {
  const rows = [rowFor('qt-1'), rowFor('qt-2'), rowFor(null)];
  assert.deepEqual(pipelineRowsToRemove(rows, 'qt-2'), ['pipeline_wr-qt-2']);
  assert.deepEqual(pipelineRowsToRemove(rows, 'qt-absent'), []);
  assert.deepEqual(pipelineRowsToRemove(rows, ''), []);
});

/* ── and the route finally calls all of it ───────────────────────────────── */

import { readFileSync } from 'node:fs';

/** The delete handler, as it actually ships. */
const deleteRoute = () => {
  const src = readFileSync('supabase/functions/server/quotes.tsx', 'utf8').split('\r\n').join('\n');
  const at = src.indexOf('quotesRouter.delete("/make-server-3eae23a6/quotes/:id"');
  assert.ok(at > 0, 'the delete route moved — re-read this file');
  return src.slice(at, src.indexOf('quotesRouter.', at + 10) > at ? src.indexOf('\n});', at) + 4 : src.length);
};

test('THE WHOLE ROUTE USED TO BE ONE kv.del, AND LEFT THE COPY ON SCREEN', () => {
  /*
   * Eric, 2026-12-03: "they are still there i want them gone."
   *
   * A quote lives in three places. `kv.del('quote:<id>')` removed the one
   * nothing displays, and `pipeline_<wr>.quote` — the copy the editor reads —
   * stayed exactly where it was.
   */
  const route = deleteRoute();
  assert.match(route, /pipelineRowsWithoutQuote\(/, 'the editor-visible copy has to be cleared');
  assert.match(route, /kv\.entriesByPrefix\("pipeline_"\)/,
    'and finding it needs the KEYS, not just the values');
});

test('THE DRAFT CACHE GOES TOO, or the quote rebuilds itself', () => {
  /*
   * `pipelineItemFrom` fills an empty quote slot from `quote_draft:<wr>`, so
   * clearing the pipeline copy without dropping the cache means the next open
   * puts the deleted quote straight back. That is the loop Eric was in.
   */
  const route = deleteRoute();
  assert.match(route, /quote_draft:\$\{wrId\}/, 'the cache is keyed by work request');
  assert.match(route, /for \(const key of draftKeys\) await kv\.del\(key\);/,
    'and it is deleted on both paths, not only when the row is removed');
});

test('THE FAILSAFE IS ENFORCED BY THE ROUTE, not just available to it', () => {
  /* A signed quote or one with a contract must be named before it will go. */
  const route = deleteRoute();
  assert.match(route, /deletionBlockers\(/);
  assert.match(route, /acknowledgementsFrom\(body, c\.req\.query\("acknowledge"\)\)/,
    'read from body or query, so a bodyless DELETE still works');
  assert.match(route, /unacknowledged\(/);
  assert.match(route, /\}, 409\);/, 'an unacknowledged blocker refuses the delete');
});

test('a deletion is written down before the record goes', () => {
  const route = deleteRoute();
  assert.match(route, /deletionTombstone\(/);
  assert.ok(route.indexOf('deletionTombstone(') < route.indexOf('await kv.del(`quote:${id}`)'),
    'the tombstone is written first, or a failure loses both');
});

test('A MISSING quote: ROW STILL CLEANS UP THE COPIES', () => {
  /*
   * That is exactly the state the old route left behind — record gone,
   * tombstone written, pipeline copy still on screen. A 404 there would make
   * the mess permanent, which is the mess Eric reported.
   */
  const route = deleteRoute();
  assert.ok(!/Quote \$\{id\} not found/.test(route), 'no 404 on a missing record');
  assert.match(route, /if \(quote\) \{/, 'the tombstone is conditional on there being one');
  /* The pipeline cleanup sits outside that branch. */
  const afterBranch = route.slice(route.indexOf('const pipelineEntries'));
  assert.match(afterBranch, /pipelineRowsWithoutQuote|pipelineRowsToRemove/,
    'the copies are cleaned regardless');
});

test('the opportunity survives unless removal is ASKED for', () => {
  /*
   * Eric, 2026-12-02: "denise can be closed out and the other three are open."
   * Deleting a quote decides this price is dead, not that the job is.
   */
  const route = deleteRoute();
  assert.match(route, /body\?\.removePipelineRow === true/);
  assert.match(route, /if \(removeRow\) \{/);
  assert.ok(route.indexOf('pipelineRowsWithoutQuote') > route.indexOf('if (removeRow) {'),
    'clearing is the else branch — the default keeps the row');
});

test('staff only, unchanged', () => {
  assert.match(deleteRoute(), /requireQuoteStaff\(c\)/);
});

/* ── the route and its only caller must agree ────────────────────────────── */

test('THE ROUTE READS THE FIELD THE EDITOR ACTUALLY SENDS', () => {
  /*
   * Eric, 2026-12-03, after the first fix shipped: "they are deleting anf
   * poping back in."
   *
   * `QuoteToContractEditor` sends `removeFromPipeline`; the route read
   * `removePipelineRow`. The checkbox never reached the server, every delete
   * took the default that KEEPS the row, and the item reappeared the moment
   * the list refetched. A route written without reading its only caller.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  const route = deleteRoute();

  const sent = editor.match(/removeFromPipeline: (\w+),/);
  assert.ok(sent, 'the editor still sends removeFromPipeline — re-read this test');
  assert.match(route, /body\?\.removeFromPipeline === true/,
    'and the route has to read that name');

  /* The old spelling stays accepted: a cached bundle must not take the wrong
     branch in silence. */
  assert.match(route, /body\?\.removePipelineRow === true/);
});

test('A 409 IS SHAPED THE WAY THE EDITOR READS IT', () => {
  /*
   * The editor arms its extra confirmation on
   * `data.code === 'QUOTE_DELETE_NEEDS_ACKNOWLEDGEMENT'` and renders
   * `data.details`. A bare `blockers` array made a 409 look like an ordinary
   * failure — the step never armed and a signed quote could not be deleted at
   * all, rather than deliberately.
   */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  assert.match(editor, /data\?\.code === 'QUOTE_DELETE_NEEDS_ACKNOWLEDGEMENT'/);
  assert.match(editor, /Array\.isArray\(data\.details\)/);

  const route = deleteRoute();
  assert.match(route, /code: "QUOTE_DELETE_NEEDS_ACKNOWLEDGEMENT"/);
  assert.match(route, /details: outstanding/);
});

test('the editor echoes back only the reasons the server named', () => {
  /* A blanket "yes to everything" would make the acknowledgement meaningless. */
  const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8');
  assert.match(editor, /acknowledge: deleteBlockers\.map\(\(b\) => b\.reason\)/);
});
