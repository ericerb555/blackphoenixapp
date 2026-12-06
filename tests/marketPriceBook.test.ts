/**
 * The market price book — what a customer is charged, and the ways it can go
 * wrong quietly.
 *
 * Three failures are worth a test each, because each one produces a number
 * that looks fine:
 *
 *   the uplift applied twice      — labour rates are themselves market + 10%,
 *                                   so a figure derived from them and uplifted
 *                                   again is 21% over market and looks like a
 *                                   price
 *   a missing price read as zero  — reads as "free" to a customer and "already
 *                                   done" to a crew
 *   an empty settings field       — Number('') is 0, so "not configured"
 *                                   becomes a deliberate nought per cent and
 *                                   sells at market with no margin
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  upliftFraction,
  marketPriceFor,
  priceLine,
  priceScope,
  DEFAULT_UPLIFT_PERCENT,
  MAX_UPLIFT_PERCENT,
  sanitisePriceBook,
  type MarketPriceBook,
} from '../supabase/functions/server/marketPriceBook.ts';

/** Seeded from the 7 Fernwood Ave budget, Haverhill MA, 2026-12-05. */
const book: MarketPriceBook = {
  prices: {
    'install-siding': {
      unit: 'sq ft', market: 4.50, samples: 1,
      source: '7 Fernwood Ave budget, Haverhill MA', asOf: '2026-12-05',
    },
    'hang-drywall': {
      unit: 'sq ft', market: 3.20, samples: 1,
      source: '7 Fernwood Ave budget, Haverhill MA', asOf: '2026-12-05',
    },
    'hardwood-flooring': {
      unit: 'sq ft', market: 13.10, samples: 1, includesMaterial: true,
      source: '7 Fernwood Ave budget, Haverhill MA', asOf: '2026-12-05',
    },
    'broken-row': { unit: 'sq ft', market: 0 },
  },
};

test('the uplift is applied exactly once', () => {
  const line = priceLine(book, { taskId: 'install-siding', qty: 1000 }, 10);
  assert.equal(line.priced, true);
  if (!line.priced) return;
  assert.equal(line.market, 4.50, 'the stored figure must stay the market figure');
  assert.equal(line.unitPrice, 4.95, '4.50 + 10% is 4.95 — not 5.45, and not 4.50');
  assert.equal(line.total, 4950);
  /* The sum of the parts, not a second multiplication. */
  assert.equal(line.unitPrice, Number((4.50 * 1.10).toFixed(2)));
});

test('a missing price is unpriced, never zero', () => {
  const missing = priceLine(book, { taskId: 'install-roofing', qty: 20 }, 10);
  assert.equal(missing.priced, false);
  if (missing.priced) return;
  assert.equal(missing.reason, 'no-entry');
  assert.ok(!('total' in missing), 'an unpriced line must not carry a total at all');
});

test('a row with an unusable figure is told apart from a row that is absent', () => {
  /* Different jobs: one is a price to find, the other a price to correct. */
  const broken = priceLine(book, { taskId: 'broken-row', qty: 5 }, 10);
  assert.equal(broken.priced, false);
  if (broken.priced) return;
  assert.equal(broken.reason, 'no-market-figure');
});

test('a line with no quantity is not a free line', () => {
  for (const qty of [0, -3, Number.NaN]) {
    const line = priceLine(book, { taskId: 'install-siding', qty }, 10);
    assert.equal(line.priced, false, `qty ${qty} should not price`);
    if (!line.priced) assert.equal(line.reason, 'no-quantity');
  }
});

test('an unconfigured uplift falls back to ten, and a typed zero is honoured', () => {
  /* Number('') is 0, which is how "not configured" silently becomes "sell at
     market with no margin". */
  for (const absent of [null, undefined, '']) {
    assert.equal(upliftFraction(absent), DEFAULT_UPLIFT_PERCENT / 100, `${String(absent)} is absent, not zero`);
  }
  /* But a zero somebody actually typed is a decision Eric is allowed to make. */
  assert.equal(upliftFraction(0), 0);
  assert.equal(upliftFraction('0'), 0);
  /* Nonsense falls back rather than producing NaN prices. */
  assert.equal(upliftFraction('abc'), DEFAULT_UPLIFT_PERCENT / 100);
  assert.equal(upliftFraction(-5), DEFAULT_UPLIFT_PERCENT / 100);
});

test('a fat-fingered uplift cannot reach a customer', () => {
  assert.equal(upliftFraction(1000), MAX_UPLIFT_PERCENT / 100);
  const line = priceLine(book, { taskId: 'install-siding', qty: 1 }, 1000);
  if (!line.priced) throw new Error('should price');
  assert.equal(line.unitPrice, 9, '4.50 capped at +100%, not +1000%');
});

test('selling at market is possible when it is asked for', () => {
  const line = priceLine(book, { taskId: 'hang-drywall', qty: 1000 }, 0);
  if (!line.priced) throw new Error('should price');
  assert.equal(line.unitPrice, 3.20);
  assert.equal(line.upliftPercent, 0);
});

test('supply-and-install is flagged, so it is never compared with labour only', () => {
  const floor = priceLine(book, { taskId: 'hardwood-flooring', qty: 420 }, 10);
  const siding = priceLine(book, { taskId: 'install-siding', qty: 1000 }, 10);
  if (!floor.priced || !siding.priced) throw new Error('should price');
  assert.equal(floor.includesMaterial, true, '13.10/sqft covers material and labour');
  assert.equal(siding.includesMaterial, false, '4.50/sqft is labour only');
});

test('provenance survives pricing, because a figure nobody can check is not evidence', () => {
  const line = priceLine(book, { taskId: 'hang-drywall', qty: 100 }, 10);
  if (!line.priced) throw new Error('should price');
  assert.match(String(line.source), /Fernwood/);
  assert.equal(line.asOf, '2026-12-05');
  assert.equal(line.samples, 1, 'one builder\'s budget is not an average, and the row says so');
});

test('a scope total never includes what it could not price', () => {
  const scope = priceScope(book, [
    { taskId: 'install-siding', qty: 1000 },     // 4950
    { taskId: 'hang-drywall', qty: 1000 },       // 3520
    { taskId: 'install-roofing', qty: 20 },      // no entry
  ], 10);

  assert.equal(scope.priced.length, 2);
  assert.equal(scope.unpriced.length, 1);
  assert.equal(scope.pricedTotal, 8470, '4950 + 3520, and nothing for the roofing');
  assert.equal(scope.complete, false, 'a scope with an unpriced line is not a quotable total');
});

test('complete is true only when every line found a price', () => {
  const all = priceScope(book, [
    { taskId: 'install-siding', qty: 100 },
    { taskId: 'hang-drywall', qty: 100 },
  ], 10);
  assert.equal(all.complete, true);

  /* An empty scope is not a complete one — otherwise "nothing to price" reads
     as "priced, zero". */
  assert.equal(priceScope(book, [], 10).complete, false);
  assert.equal(priceScope(book, [], 10).pricedTotal, 0);
});

test('an absent book prices nothing and claims nothing', () => {
  for (const empty of [null, undefined, { prices: {} }]) {
    const scope = priceScope(empty as any, [{ taskId: 'install-siding', qty: 10 }], 10);
    assert.equal(scope.complete, false);
    assert.equal(scope.pricedTotal, 0);
    assert.equal(scope.unpriced.length, 1);
  }
  assert.equal(marketPriceFor(null, 'install-siding'), null);
  assert.equal(marketPriceFor(book, ''), null);
});

/* ── what may be saved ──────────────────────────────────────────────────── */

test('a bad entry is dropped, never coerced to zero', () => {
  const cleaned = sanitisePriceBook({
    'install-siding': { unit: 'sq ft', market: 4.5 },
    'negative':       { unit: 'sq ft', market: -2 },
    'zero':           { unit: 'sq ft', market: 0 },
    'not-a-number':   { unit: 'sq ft', market: 'abc' },
    'no-unit':        { market: 9.99 },
    'blank-unit':     { unit: '   ', market: 9.99 },
  });
  assert.deepEqual(Object.keys(cleaned), ['install-siding']);
  /* Coercing to zero would store the one value the lookup reads as "no price",
     which is how a typo becomes a line the customer is charged nothing for. */
  assert.equal('zero' in cleaned, false);
  assert.equal('negative' in cleaned, false);
});

test('a unit is required, because 4.50 means nothing on its own', () => {
  const cleaned = sanitisePriceBook({ 'x': { market: 4.5 } });
  assert.deepEqual(cleaned, {});
});

test('stray keys cannot reach the book', () => {
  const cleaned = sanitisePriceBook({
    'ok-key_1.2':        { unit: 'ea', market: 1 },
    'bad key with space':{ unit: 'ea', market: 1 },
    '../../etc/passwd':  { unit: 'ea', market: 1 },
    '<script>':          { unit: 'ea', market: 1 },
  });
  assert.deepEqual(Object.keys(cleaned), ['ok-key_1.2']);
});

test('provenance is kept and trimmed, and money is rounded to the cent', () => {
  const cleaned = sanitisePriceBook({
    'hang-drywall': {
      unit: ' sq ft ', market: 3.2049, samples: 2.9,
      source: '  7 Fernwood Ave budget  ', asOf: ' 2026-12-05 ', includesMaterial: true,
    },
  });
  const e = cleaned['hang-drywall'];
  assert.equal(e.unit, 'sq ft');
  assert.equal(e.market, 3.2);
  assert.equal(e.samples, 2, 'samples is a count, so it floors rather than rounds up');
  assert.equal(e.source, '7 Fernwood Ave budget');
  assert.equal(e.asOf, '2026-12-05');
  assert.equal(e.includesMaterial, true);
});

test('includesMaterial defaults to absent rather than false-y guesswork', () => {
  const cleaned = sanitisePriceBook({ 'a': { unit: 'ea', market: 1, includesMaterial: 'yes' } });
  assert.equal('includesMaterial' in cleaned['a'], false, 'only a real boolean true sets it');
});

test('rubbish in gives an empty book, not a crash', () => {
  for (const junk of [null, undefined, 'string', 42, []]) {
    assert.deepEqual(sanitisePriceBook(junk), {});
  }
});
