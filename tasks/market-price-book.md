# PLAN — a market price book, so "ten percent over average" has an average

Eric, 2026-12-05: *"i want to be 10 percent over average"*, and *"sub it out,
we do some ourselves"*.

The rule needs a number to be ten percent over. Today there isn't one. This is
the record of what the market charges per unit of work, which is the input the
pricing model decided in [[budget-sheet-vs-our-quote]] depends on:

```
LINE PRICE = market unit price x 1.10     <- same whether subbed or self-performed
OUR COST   = sub's bid  |  hours x wage + burden
```

## It is NOT the price book that already exists

`deck_price_book:global` is live, admin-gated, with a working GET and PUT at
`/deck-price-book` (`index.tsx:6908` and `:6931`) and a reader in
`/quote/price-lines` that reports `matchedOn: 'price-book'`.

**Do not extend it.** Its own comment says it holds *"prices the company
pays"* — cost. This new book holds what the MARKET charges. Two different
quantities, and merging them is how a cost ends up quoted as a price. Checked
2026-12-05: `deck_price_book:global` has never been written — **zero entries** —
so there is also nothing there to migrate.

## Shape

New key `market_price_book:global`, same record style as its neighbour:

```ts
{
  prices: {
    'install-siding': {
      unit: 'sq ft',
      market: 4.50,            // what the market charges, NOT our cost
      source: '7 Fernwood Ave budget, Haverhill MA',
      asOf: '2026-12-05',
      samples: 1,
    },
    // ...
  },
  lastSaved, updatedBy
}
```

Keyed by `TaskTemplate.id` so a scope line already knows its own key through
`ScopeLine.taskId`. A task with no entry is **unpriced**, not zero — see below.

### Why `source`, `asOf` and `samples` are not decoration

[[prices-move-and-an-assistant-explains-why]] — a price is a moving thing and
something has to explain why it moved. A bare number in a map cannot be
checked, argued with, or aged out. `priceAsOf` and `matchedOn` already exist on
the material side of `/quote/price-lines` for exactly this reason; this follows
that precedent rather than inventing one.

**`samples: 1` is the honest admission.** One builder's budget is not an
average. See the caveat at the end.

## The ten percent lives in config, not in the entries

Store the market figure. Apply the uplift at pricing time from a single
configured value, so:

- the book stays a factual record of the market and can be checked against
  reality,
- changing the uplift from 10% to anything else is one number, not a rewrite,
- and nothing can be marked up twice by storing an already-uplifted figure.

That last one is the live risk: labour rates were set to market + 10% on
2026-12-05, so a unit price *derived* from those rates and then uplifted again
would put a self-performed line 21% over market.

## Seed, from the Haverhill sheet

Derived 2026-12-05, every figure traceable to a line on that budget:

| task | unit | market | from |
|---|---|---|---|
| `install-siding` | sq ft | $4.50 | Siding Labor $4,500 / 10 sq |
| siding material | sq ft | $3.80 | Siding Materials $3,800 / 10 sq |
| `hang-drywall` | sq ft | $3.20 | Plaster Blueboard Labor $3,200 / 1,000 sqft |
| blueboard material | sq ft | $1.00 | Plaster Blueboard Material $1,000 / 1,000 sqft |
| foundation concrete | yard | $300 | House Foundation Material $4,500 / 15 yards |
| plumbing rough | fixture | $1,600 | Plumbing Labor $8,000 / 5 fixtures |
| hardwood flooring | sq ft | $13.10 | Hardwood Flooring $5,500 / 420 sqft — supply AND install together, so it is not comparable to the labour-only rows above and must be marked as such |

The drywall row is the one with independent corroboration: our own
`hang-drywall` template says 0.05 hr/sqft, and $3.20/sqft at that productivity
implies about $64/hr — within 16% of the $65 Eric gave for drywall subs. Two
unrelated sources agreeing is the reason to trust the method.

## A task with no market price is UNPRICED

Not zero, and not silently fallen back to hours × rate.

`ScopeQuotePanel` already refuses to send a quote that is short and names the
offending lines — *"a line out to a subcontractor with no number back is not a
zero"*. Same rule here: a missing market price is a gap the estimator has to
fill, shown as a gap. A zero reads as "free" to a customer, which is the
failure already recorded in [[budget-sheet-vs-our-quote]] about struck-out
lines.

## Work

1. `marketPriceBook.ts` beside `quoteMargins.ts` — pure, so the test runner can
   load it. Resolve a task id to a market price, apply the configured uplift,
   and report `unpriced` when there is no entry. **The arithmetic lives here,
   not in a route.** Every time it has lived in a route in this codebase, that
   is where the fault was found.
2. `GET` / `PUT /market-price-book`, admin-gated, modelled line for line on the
   deck price book routes above.
3. Seed the table from the sheet, with provenance.
4. Surface it in `PricingSettings`, next to labour rates — one screen for what
   things cost and what they sell for.
5. Wire `ScopeQuotePanel` to price from it, falling back to unpriced rather
   than to hours.
6. Tests: uplift applied exactly once; a missing entry is unpriced and never
   zero; a supply-and-install entry is never compared against a labour-only
   one.

## `bidOut` is the cost side, and stays out of this

`ScopeLine` already carries `bidOut` and `bidAmount`. When a sub's number comes
back it sets what the line COSTS us. It must never set the price — otherwise
the customer is charged less for the same work whenever a sub happens to be
cheap, which throws away the margin the whole model exists to earn.

## The caveat that matters most

**One builder's budget for one job in Haverhill is not a market average.**

Everything above is seeded from a single sample, and the table says so with
`samples: 1`. It is a starting point that is better than the nothing we have,
not a market survey. Two things make it real:

- **more samples** — every sub bid that comes back is a data point, and
  `bidPackageModel` plus the bid room already exist to capture them, which
  would make this table maintain itself rather than be retyped;
- **Eric's own knowledge** — he gave four trade rates off the top of his head
  on 2026-12-05 and they corroborated the sheet.

Until `samples` is above 1 for a row, treat the figure as Eric's judgement with
a reference beside it, not as an average.
