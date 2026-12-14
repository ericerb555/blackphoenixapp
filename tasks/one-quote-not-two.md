# PLAN — one quote, not two copies of one

Eric, 2026-12-13: *"now fix the quote copies too"*, after the editor's delete
turned out to have left three pipeline rows showing quotes that were deleted
eleven days earlier.

## The disease, already written down

`acceptanceMirror.ts`, built by an earlier session for the acceptance fields
alone, states it exactly:

> A quote lives twice: `quote:<id>`, which the payment and signing routes read
> and write, and `pipeline_<workRequestId>.quote`, which the quote editor and
> the PDF read. **Nothing keeps them in step by construction — each route that
> writes one has to remember the other.**

It fixed six named acceptance fields. Every other field is still on its own.

    writers of quote:<id>              18  (index.tsx 11, quotes 2, deliverables 2, +3)
    writers of pipeline_<wr> rows      13  (index.tsx 8, pipeline 3, +2)
    files reading the inline .quote     8

## What production holds today, measured 2026-12-13

| quote | `quote:` | pipeline copy | |
|---|---|---|---|
| `qt-1796768339361` Add Gate | **$0** | **$2,677.50** | **live disagreement** |
| `qt-wr_…1wag8` Michael | $53,545.47 | $53,545.47 | agree |
| `qt-wr_…mopwa` Painting, Jessica | — | $99,939.00 | pipeline only |
| `qt-wr_…3adc93` / `…410a83` / `…75b6aa` junk | — | $537.20 / $875.20 / $392.87 | pipeline only |
| `qt-1792273967124` Blow Drying, Sarah | $15,864.79 `sent` | *(cleared 2026-12-13)* | tombstoned yet still present |

Two of those are not tidiness:

- **Add Gate prices differently depending on which record you read**, and the
  PDF reads the pipeline copy. The customer would see $2,677.50 against a
  ledger that says nothing was quoted.
- **Sarah's quote has a deletion tombstone AND a live `quote:` record.** The
  2026-12-02 session wrote the tombstone and did not remove the record. Its
  pipeline copy was cleared today on the strength of that tombstone, so the
  figures still exist and nothing is lost — but whether that quote is dead or
  live is now a question only Eric can answer.

## The shape of the fix, in stages

Doing this in one pass means editing thirty-one write sites across the money
paths of a live system in an afternoon. The stages below each stand on their
own and each leaves the app working.

### Stage A — ONE WRITER (the change that stops new divergence)

- [x] A1. `quoteStore.ts`, generalising `acceptanceMirror.ts` rather than
      sitting beside it: `writeQuote(id, quote, { workRequestId })` writes
      `quote:<id>` and merges the same fields into `pipeline_<wr>.quote`,
      stamping `quoteSyncedAt` on both. The acceptance stamp keeps its own
      rules — it is about what somebody agreed to and must not be overwritten
      by a later edit — so `acceptanceMirror` is CALLED by this, not replaced.
- [x] A2. Point all 18 `kv.set(\`quote:...\`)` sites at it. Mechanical, but it
      is the whole of "each route has to remember the other".
- [x] A3. Pipeline writers that touch `.quote` go through it too, so the
      merge cannot be bypassed from the other side.
- [x] A4. A test that FAILS on a new `kv.set(\`quote:` outside the store —
      the only thing that keeps this true in six months.

**Read paths are untouched in Stage A.** Nothing on screen changes; the two
copies simply stop drifting apart from today.

### Stage B — ONE READER

**REORDERED, 2026-12-14.** B2 said "point the PDF, the editor and the customer
view at it". Tracing the readers first showed why that cannot be one step:

    the customer    GET /quotes/by-token/:token  ->  quote:<id>
    the office      the editor and the PDF       ->  pipeline_<wr>.quote

Pointing the customer's link at a resolver would have changed Add Gate from $0
to $2,677.50 **on a link already sent**, as a side effect of a refactor rather
than a decision anybody took. So the resolver and the audit shipped first, the
office's readers move next, and the customer's path moves only once Stage C has
settled the records — which is now a one-line change with nothing hiding
behind it. C1 was brought forward for the same reason: Eric cannot settle what
he cannot see.

- [x] B1. `readQuote(idOrWorkRequestId)` resolves the pair, prefers the newer
      by `updatedAt`, and REPORTS a disagreement rather than silently picking.
- [ ] B2. Point the PDF, the editor and the customer view at it. These are the
      three projections already known to drop fields silently — `quoteDoc`,
      `customerQuoteView`, `readQuote` — so this is where the risk lives, and
      it wants its own session and its own testing.

### Stage C — the records that already disagree

- [x] C1. A READ-ONLY audit route listing every quote whose copies differ,
      with both figures. No writes.
- [ ] C2. Eric decides each one. The Add Gate quote is a price: $0 or
      $2,677.50 is his call, not a merge rule's.
- [ ] C3. Sarah's quote: dead or live. If live, its pipeline copy is
      restorable from the `quote:` record, which still holds every figure.

### Stage D — later, and only if B has been quiet

Collapse to one record and make the pipeline copy a projection. That is the
real end state. It is not today's work and must not be started as if it were.

## How this gets tested, given it cannot be tested on production

- The merge and the resolution are PURE functions, so they get real unit
  tests — the same shape `acceptanceMirror` already has.
- The audit route (C1) reads production and writes nothing, which is how the
  divergence gets measured without risking it.
- A preview branch cannot reach the store (its `sb_secret_` key resolves to
  anon, so every table read is denied), so "test it on a branch" is not
  available here and pretending otherwise would be worse than saying so.

## Not in this

- No change to what a customer sees until Stage B, deliberately.
- No deletion of either record. Stage D is where that is decided, with
  evidence from B.
- No repair of a live figure without Eric naming which one is right.

## Review

_(to be filled in when the items are done)_
