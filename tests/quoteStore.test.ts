/**
 * ONE QUOTE, TWO RECORDS, ONE WRITER.
 *
 * Eric, 2026-12-13: *"now fix the quote copies too"*.
 *
 * `quote:<id>` and `pipeline_<wr>.quote` are the same quote, and eighteen
 * routes wrote the first while each was supposed to remember the second.
 * Production that day held `qt-1796768339361` at **$0** on the record and
 * **$2,677.50** on the pipeline copy — and the PDF prices from the pipeline
 * copy, so the customer would have seen a number the ledger did not know.
 *
 * These tests hold the rule that stops it recurring, and in particular the two
 * things it must NOT do: overwrite a newer edit, and lose an agreement.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePipelineQuote, resolveQuotePair } from '../supabase/functions/server/quoteMerge.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const at = (iso: string, extra: Record<string, unknown> = {}) =>
  ({ id: 'qt-1', totalCost: 100, updatedAt: iso, ...extra });

/* ── the copies stop drifting ─────────────────────────────────────────────── */

test('a row with no quote simply takes the one being saved', () => {
  const d = resolvePipelineQuote(undefined, at('2026-12-13T10:00:00Z'));
  assert.equal(d.action, 'set');
  assert.equal(d.quote.totalCost, 100);
});

test('THE NEWER EDIT WINS, WHICHEVER COPY HOLDS IT', () => {
  /* The Add Gate case: a route saving $0 must not be able to overwrite a
     pipeline copy that was edited later and says $2,677.50. */
  const older = at('2026-12-13T10:00:00Z', { totalCost: 0 });
  const newer = at('2026-12-13T11:00:00Z', { totalCost: 2677.5 });

  const refused = resolvePipelineQuote(newer, older);
  assert.equal(refused.action, 'kept-newer');
  assert.equal(refused.quote, null, 'an older writer overwrote a newer pipeline copy');
  assert.match(refused.reason, /newer/);

  // And the other way round it writes — the figure the later edit carries.
  const written = resolvePipelineQuote(older, newer);
  assert.equal(written.action, 'merged');
  assert.equal(written.quote.totalCost, 2677.5);
});

test('two saves at the same instant are one save, and write', () => {
  /* Refusing equal timestamps would make a quote unsavable whenever the clock
     is coarse — a worse failure than the one being prevented. */
  const d = resolvePipelineQuote(at('2026-12-13T10:00:00Z'), at('2026-12-13T10:00:00Z', { totalCost: 250 }));
  assert.equal(d.action, 'merged');
  assert.equal(d.quote.totalCost, 250);
});

test('a copy with no timestamp at all is still replaceable', () => {
  /* Older rows predate `updatedAt`. Treating "no date" as "infinitely new"
     would freeze them for ever. */
  const d = resolvePipelineQuote({ id: 'qt-1', totalCost: 1 }, at('2026-12-13T10:00:00Z'));
  assert.equal(d.action, 'merged');
  assert.equal(d.quote.totalCost, 100, 'the incoming figure did not win');
});

/* ── an agreement is never lost ───────────────────────────────────────────── */

test('A SIGNATURE ON THE PIPELINE COPY SURVIVES A LATER EDIT', () => {
  /*
   * The failure `acceptanceMirror` was built for, from the other direction:
   * Michael signed for $51,269.18 and paid a deposit against it. An edit saved
   * afterwards must not erase that from the copy the editor reads.
   */
  const agreed = at('2026-12-13T10:00:00Z', {
    status: 'approved',
    agreedTotal: 51269.18,
    agreedAt: '2026-12-01T00:00:00Z',
    signature: { signedAt: '2026-12-01T00:00:00Z', name: 'Michael Saverse' },
  });
  const edit = at('2026-12-13T12:00:00Z', { totalCost: 60000, status: 'draft' });

  const d = resolvePipelineQuote(agreed, edit);
  assert.equal(d.action, 'merged');
  assert.equal(d.quote.totalCost, 60000, 'the edit itself was dropped');
  assert.equal(d.quote.agreedTotal, 51269.18, 'the agreed total was lost');
  assert.equal(d.quote.signature.name, 'Michael Saverse', 'the signature was lost');
  assert.equal(d.quote.status, 'approved', 'the agreement was downgraded to a draft');
  assert.equal(d.quote.approvalStatus, 'approved', 'the field the editor reads was not set');
});

test('an unaccepted copy carries no stamp, so a plain edit just writes', () => {
  const d = resolvePipelineQuote(at('2026-12-13T10:00:00Z', { status: 'draft' }), at('2026-12-13T12:00:00Z', { totalCost: 7 }));
  assert.equal(d.action, 'merged');
  assert.equal(d.quote.totalCost, 7);
});

test('nothing to write is not a write', () => {
  assert.equal(resolvePipelineQuote(at('2026-12-13T10:00:00Z'), null).quote, null);
  assert.equal(resolvePipelineQuote(at('2026-12-13T10:00:00Z'), undefined).quote, null);
});

/* ── the shape of the writer ──────────────────────────────────────────────── */

test('the writer reads the work request off the quote, so no caller forgets it', () => {
  const store = strip(read('supabase/functions/server/quoteStore.ts'));
  assert.match(store, /str\(options\?\.workRequestId\) \|\| str\(quote\?\.workRequestId\)/);
});

test('IT NEVER CREATES A PIPELINE ROW', () => {
  /*
   * A quote existing does not mean an opportunity belongs on the board, and
   * inventing one is how a deleted job comes back — which is the bug Eric was
   * looking at when he asked for this.
   */
  const store = strip(read('supabase/functions/server/quoteStore.ts'));
  assert.match(store, /if \(!row \|\| typeof row !== 'object'\) \{\n    return \{ action: 'no-row'/);
  /* The only `kv.set` on a pipeline key spreads an existing row. */
  const sets = store.match(/await kv\.set\(pipelineKey, \{\n    \.\.\.row,/g) || [];
  assert.equal(sets.length, 1, 'the pipeline row is written somewhere other than the one merge');
});

test('it calls the acceptance mirror rather than restating its rules', () => {
  /* The rule is in `quoteMerge.ts`; the store is the part that touches kv. */
  const merge = strip(read('supabase/functions/server/quoteMerge.ts'));
  assert.match(merge, /from "\.\/acceptanceMirror\.ts"/);
  assert.doesNotMatch(merge, /agreedDiscount/, 'the acceptance field list is copied here');
  /* And the store defers to it rather than deciding for itself. */
  const store = strip(read('supabase/functions/server/quoteStore.ts'));
  assert.match(store, /resolvePipelineQuote\(row\.quote, dated\)/);
  assert.doesNotMatch(store, /acceptanceStampOf/, 'the store decides acceptance itself again');
});

/* ── and it stays the only writer ─────────────────────────────────────────── */

test('NOTHING WRITES quote:<id> EXCEPT THE STORE', () => {
  /*
   * The whole of Stage A. Eighteen routes wrote this key directly and each was
   * supposed to remember the pipeline copy; `qt-1796768339361` is what that
   * looked like in production — $0 on the record, $2,677.50 on the copy the
   * customer's PDF prices from.
   *
   * This is the assertion that keeps it true in six months, when somebody adds
   * a nineteenth route and reaches for `kv.set` because every neighbour does.
   */
  const offenders: string[] = [];
  for (const file of [
    'supabase/functions/server/index.tsx',
    'supabase/functions/server/quotes.tsx',
    'supabase/functions/server/deliverables.tsx',
    'supabase/functions/server/design-projects.tsx',
    'supabase/functions/server/aiActions.ts',
    'supabase/functions/server/quote-from-blueprint.tsx',
    'supabase/functions/server/quoteAttachments.ts',
    'supabase/functions/server/trash-estimator.tsx',
    'supabase/functions/server/pipeline.tsx',
  ]) {
    const src = strip(read(file));
    if (/kv\.set\(`quote:/.test(src)) offenders.push(file);
  }
  assert.deepEqual(offenders, [],
    `these write quote:<id> directly instead of through writeQuote: ${offenders.join(', ')}`);

  /* And the store is where that write lives. */
  assert.match(strip(read('supabase/functions/server/quoteStore.ts')), /await kv\.set\(`quote:\$\{quoteId\}`, dated\)/);
});

test('every repointed caller imports the writer', () => {
  for (const file of [
    'supabase/functions/server/index.tsx',
    'supabase/functions/server/quotes.tsx',
    'supabase/functions/server/deliverables.tsx',
    'supabase/functions/server/design-projects.tsx',
    'supabase/functions/server/aiActions.ts',
    'supabase/functions/server/quote-from-blueprint.tsx',
  ]) {
    const src = read(file);
    if (!/writeQuote\(/.test(strip(src))) continue;
    assert.match(src, /import \{ writeQuote \} from "\.\/quoteStore\.ts";/, `${file} calls writeQuote without importing it`);
  }
});

test('A FIELD THAT LIVES ONLY ON THE PIPELINE COPY SURVIVES A WRITE', () => {
  /*
   * `tests/paymentProgress.test.ts` caught the first version of this function
   * replacing the pipeline copy wholesale: *"the two copies differ elsewhere
   * on purpose, and overwriting wholesale would discard the editor's work"*.
   *
   * A payment route holds a quote fetched for its own purposes. Saving it must
   * not erase a field the editor put on the other copy.
   */
  const editorsCopy = at('2026-12-13T10:00:00Z', {
    processSteps: ['demo', 'frame', 'finish'],
    internalNote: 'access through the side gate',
  });
  const paymentRoutesCopy = at('2026-12-13T11:00:00Z', { paymentSchedule: [{ due: 1000, paid: true }] });

  const d = resolvePipelineQuote(editorsCopy, paymentRoutesCopy);
  assert.deepEqual(d.quote.processSteps, ['demo', 'frame', 'finish'], "the editor's steps were discarded");
  assert.equal(d.quote.internalNote, 'access through the side gate');
  assert.equal(d.quote.paymentSchedule[0].paid, true, 'the payment did not reach the copy the editor reads');
});

test('a caller that mirrors its own fields can opt out', () => {
  /* `settleQuotePayment` carries only `paymentSchedule` across, and that
     restraint predates this writer by a fortnight. */
  const store = strip(read('supabase/functions/server/quoteStore.ts'));
  assert.match(store, /options\?\.mirror === false/);
  const index = strip(read('supabase/functions/server/index.tsx'));
  const settle = index.slice(index.indexOf('async function settleQuotePayment('));
  assert.match(settle.slice(0, settle.indexOf('\n  return out;\n}')), /mirror: false/);
});


/* ── Stage B: reading the pair ────────────────────────────────────────────── */

test('A DISAGREEMENT IS REPORTED, NOT SWALLOWED', () => {
  /*
   * The whole point of the reader. `qt-1796768339361` held $0 on the record and
   * $2,677.50 on the pipeline copy, and neither screen could show that: the
   * office reads one copy, the customer's link reads the other.
   */
  const record = { id: 'q', totalCost: 0, status: 'draft', updatedAt: '2026-12-10T00:00:00Z' };
  const copy = { id: 'q', totalCost: 2677.5, status: 'draft', updatedAt: '2026-12-11T00:00:00Z' };

  const r = resolveQuotePair(record, copy);
  assert.equal(r.disagrees, true);
  assert.equal(r.source, 'pipeline', 'the newer copy is the one to read');
  assert.equal(r.quote.totalCost, 2677.5);
  assert.match(r.differences.join(' '), /totalCost: record 0 vs pipeline 2677\.5/);
});

test('agreeing copies are not a disagreement', () => {
  const both = { id: 'q', totalCost: 53545.47, status: 'approved', updatedAt: '2026-12-01T00:00:00Z' };
  const r = resolveQuotePair(both, { ...both });
  assert.equal(r.disagrees, false);
  assert.deepEqual(r.differences, []);
});

test('a field only one copy has ever carried is not a disagreement', () => {
  /* The normal state of these two records. Crying wolf on every quote is how
     a warning gets ignored. */
  const r = resolveQuotePair(
    { id: 'q', totalCost: 100, status: 'sent', updatedAt: '2026-12-01T00:00:00Z' },
    { id: 'q', totalCost: 100, updatedAt: '2026-12-01T00:00:00Z' },
  );
  assert.equal(r.disagrees, false);
});

test('one copy missing is reported as a source, not a conflict', () => {
  assert.deepEqual(
    resolveQuotePair({ id: 'q', totalCost: 1 }, null),
    { quote: { id: 'q', totalCost: 1 }, source: 'record', disagrees: false, differences: [] },
  );
  assert.equal(resolveQuotePair(null, { id: 'q' }).source, 'pipeline');
  assert.equal(resolveQuotePair(null, null).source, 'neither');
});

test("THE CUSTOMER'S LINK IS DELIBERATELY NOT MOVED YET", () => {
  /*
   * `GET /quotes/by-token/:token` reads `quote:<id>` alone, and must keep doing
   * so until the records that disagree have been settled. Pointing it at the
   * resolver would change the price on a link already sent — Add Gate would go
   * from $0 to $2,677.50 — as a side effect of a refactor rather than as a
   * decision somebody took.
   */
  const index = strip(read('supabase/functions/server/index.tsx'));
  const token = index.slice(index.indexOf("app.get('/make-server-3eae23a6/quotes/by-token/:token'"));
  const body = token.slice(0, token.indexOf('\n});'));
  assert.match(body, /await kv\.get\(`quote:\$\{record\.quoteId\}`\)/, 'the customer path changed source');
  assert.doesNotMatch(body, /readQuotePair/, 'the customer path was moved onto the resolver before Stage C');
});

test('the audit route reads and writes nothing', () => {
  const quotes = strip(read('supabase/functions/server/quotes.tsx'));
  const route = quotes.slice(quotes.indexOf('quotesRouter.get("/make-server-3eae23a6/quotes/audit/copies"'));
  const body = route.slice(0, route.indexOf('\n});'));
  assert.match(body, /requireQuoteStaff/, 'the audit is open to anybody');
  assert.doesNotMatch(body, /kv\.set\(|kv\.del\(/, 'the audit writes');
  /* It names what differs rather than summarising, because which figure is
     right is a question about the job. */
  assert.match(body, /differences: resolution\.differences/);
});
