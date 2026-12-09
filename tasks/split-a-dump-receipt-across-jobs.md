# PLAN (not approved) — one dump receipt, several jobs, split for accountability

Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a dump reciept it
should allow me to spilt up the cost between the jobs to keep accountability"*

**The codebase has already answered this question once, for hours.** A time
entry is one record with `allocations` across jobs, and `jobTracker` asks each
job which of them belong to it. A dump run is the same shape: one receipt, one
truck, several jobs' rubbish on it.

## What exists, checked 2026-12-08

| piece | where | state |
|---|---|---|
| a receipt, appended one at a time, server side | `jobReceipt.ts`, `jobReceipts.tsx` | live; `PurchaseEntry` is the shape `job-financials` already rolls into a job's cost |
| `dump-fees` as a category | `RECEIPT_CATEGORIES` in `jobReceipt.ts` | already there |
| reading the photo | `POST /job-financials/read-receipt` | live since 2026-12-02 — suggests, never saves |
| several photos per receipt, and a receipt as a credit | shipped 2026-12-05..08 by another session | live |
| **one job per receipt** | `ReceiptContext.jobId`, and `addReceipt` refuses with *"Which job is this for?"* | **this is the limit Eric has hit** |
| the precedent for splitting | `jobTracker.ts` — time entries carry `allocations`, capped at the entry's own total, with the unallocated remainder reported and never guessed | live and tested |

## The shape, following the precedent rather than inventing one

1. **One receipt record, with allocations.** `JobReceipt` gains
   `allocations?: Array<{ jobId: string; amount: number }>`. The photograph, the
   vendor, the ticket number and the total stay on **one** record — which is the
   accountability Eric is asking for. Several records each holding a share would
   mean several answers to "what did that dump run cost".
2. **The rules are the time-entry rules, deliberately.** Allocations sum to no
   more than the receipt's total; the remainder is **unallocated and visible**,
   never spread by guesswork. `jobTracker`'s own note is the reason: *"guessing
   which job an unallocated hour belonged to is exactly the kind of invention
   this module exists to avoid."*
3. **Nothing is written to the receipts already recorded.** A receipt with no
   `allocations` means all of it sits on its `jobId`, which is exactly what it
   means today — so the rollups read both shapes and no migration touches live
   data.
4. **The rollup reads allocations.** `job-financials` sums a job's purchases;
   it must take this receipt's *share* for that job rather than its total. This
   is the one genuinely load-bearing change, and the one to test hardest: a
   receipt counted whole against three jobs triples a cost.
5. **The split UI is the obvious one** — pick the jobs, type each amount, with a
   remaining figure that has to reach zero (or be deliberately left over) and an
   "even split" button for the common case.
6. **Who pays it back is unchanged.** `submittedBy` comes from the verified
   token and never from the body — splitting a cost across jobs does not change
   who is owed the money.

## One real problem: another session is in these files right now

Commits in the last hours, all on the receipt path:

    a374d8140  A receipt can be a credit, and a credit comes off what the job spent
    fccbd7039  Cleanup 1 and 2: delete a form that lied, and end the two-ledger split
    e1f9bd0ac  The job tracker had nothing to track against
    9e8ef8ff2  The receipt reader fills in everything the receipt prints
    6e9bbc47f  A receipt can have several photos, and you can see the ones you took

`JobDetail.tsx`, `jobReceipt.ts` and the cost rollup are exactly where this
plan has to work, and a credit is a signed amount — which interacts with an
allocation directly (does a credit split too? it should, by the same rule).

**So this is Eric's call:** build it now and merge carefully against that
session, or let the credit work land first and build on top of it. My
recommendation is to wait for it to land — the rollup is the load-bearing part
and both changes are editing it.

**Nothing in this file is approved and no code has been changed.**

---

**Eric's decision, 2026-12-08:** *"yes wait for that to land then build the
split."* So this is queued behind the receipt-credit work, deliberately. If you
are the session doing that work: nothing here is being built on top of your
files yet, and the open question across the two is whether a CREDIT splits
across jobs as well. By the allocation rule it should, signed, capped by
absolute value.

---

## And a PDF on the receipt — Eric, 2026-12-08

*"can the recipt also have a photo or an attachent pdf to attach to it"*

**Photos: already there, and several.** `JobDetail`'s receipt form holds
`photos: string[]`, uploaded one at a time — sequential on purpose, *"these are
phone photos on a van's signal"* — and only the FIRST photo of an empty form is
sent to the reader, so attaching page two cannot quietly undo a correction.
`receiptUrl` keeps the first photo so everything reading the older single-photo
shape still works.

**A PDF cannot be attached today, and it is blocked in three places:**

1. `/images/upload`, the route that form uses, maps image types only and decides
   from the leading bytes (`image-upload.tsx`).
2. The server's own `keepPhoto` on the receipts route runs `sniffImage` —
   JPEG/PNG/WebP — and answers *"That file is not an image we can read."*
3. `POST /job-financials/read-receipt` validates `^data:image/`, so a stored PDF
   could not be read even if it were attached.

### What it takes, in two unequal halves

**Attaching and viewing one: small.** A `%PDF-` signature in the sniffer, a
`kind` per attachment so the record says what each file is, a **private** bucket
(a supplier invoice is not public artwork), and a viewer that LINKS it rather
than rendering an `<img>` at a PDF. Note the SVG precedent in `imageSniff.ts`
when writing this: that omission is deliberate and a PDF is a different case —
not executed in page context — but it still has no business in a public bucket.

**Reading one: separate, and do it in the browser.** The model needs an image,
so page one has to be rasterised. Doing that client-side with pdf.js at capture
time produces exactly the `data:image/...` URL the existing reader already
accepts, and costs the server nothing — the same shape as HEIC being converted
on the device. A server-side rasteriser in an edge function is the version to
avoid.

Built together with the split: same files, same session to merge against.
