# The junk removal flow, end to end

Eric, 2026-12-02: *"well plan the rebuild and do it"* — after a day of patching
this flow one piece at a time (required fields, the conversion to a job, the
priced draft, the junk line editing, the outcome marking, the alert routing).

This is the flow as it actually is, every seam traced in the code, and what is
wrong at each one. Nothing here is inferred from a name.

## The flow

    1  PRICE      JunkPricer / TrashEstimatePanel / a texted junk link
                  → POST /trash-estimator/... (anonPricer or signed-in)
                  → estimate:<id>, lines summing to cost.likely

    2  SUBMIT     "Ask us to confirm"
                  → /estimates/:id/ask-us-to-confirm  (signed in)
                  → /confirm-anonymous                (no account)
                  → name, phone, email, address, description all required
                  → admin_alerts + staff email + openJobForEstimate

    3  JOB        persistWorkRequest → wr:<id>, wr_index, all_work_requests,
                  the work_requests table, and a job id stamped by ensureJobId
                  → quote_draft:<wrId> holding the estimate's pricing

    4  QUOTE      Eric opens it; quoteDraftFor returns the cached draft without
                  spending AI; pipelineItemFrom builds the pipeline quote the
                  editor reads and edits; he mints and sends a numbered quote

    5  ACCEPT     customer verifies their email (claims the estimate AND the
                  job), signs in, accepts → acceptanceMirror writes both copies

    6  DEPOSIT    $20 junk deposit, or a quote draw

    7  CREW       office books a crew; they clock on and add receipts

## The four seams

### 1. The job is invisible where Eric works — WORST OF THE FOUR

`openJobForEstimate` writes `wr:<id>` and `quote_draft:<wrId>`. It does NOT
write `pipeline_<wrId>`.

The pipeline board and the quote editor both read `pipeline_<wrId>` — that is
the standing note in `quote-editor-reads-the-pipeline-record`. On the normal
intake path the record is created by `autoDraftQuote`, which runs off
`POST /work-requests` through `afterResponse`. The conversion calls
`persistWorkRequest` directly, so `autoDraftQuote` never runs and no pipeline
record exists.

So the job is real, it is in the work-request store, and it is on neither the
board nor the editor until somebody presses Generate.

**Not fixed by routing through `/work-requests` instead.** That would spend a
fresh `quote-generator` takeoff to re-estimate a job that already has a
photo-read price, and produce a construction-shaped estimate that ignores the
junk draft entirely. The right fix is to write the pipeline item from the draft
we already have, which costs nothing.

### 2. A booked junk job cannot be clocked on to

The slot booking at `trash-estimator.tsx:1693` writes
`appointment:<id>` carrying `estimateId: record.id` — and no `workRequestId`.

`bookedJobIds` reads `a.workRequestId || a.estimateId`, so the crew's booked
set holds an ESTIMATE id. Punch-in validates the job id against that set, so it
does not match, and the refusal is "That job is not yours to clock on to."

The estimate has a `workRequestId` now, so the appointment can carry it.

### 3. A paid junk deposit does not make the job active

`junkDeposit.ts` is keyed entirely on the estimate: `JUNK_DEPOSIT_METADATA_KEY
= 'junk_estimate_id'`, `junkDepositPaid(estimate)` reads
`estimate.deposit.paidAt`. Nothing touches the work request.

On the construction side a paid deposit is what makes a job active and lets the
office put a crew on it (`jobActiveAndCrew`, built 2026-12-01). The junk path
has its own $20 deposit that marks the estimate and leaves the job `pending`,
so the crew-booking flow never opens for it.

**DONE.** Eric, 2026-12-02: *"lets make number 3 real"*. A paid junk deposit
now advances the job exactly as a quote deposit does.

The forward-only rule was extracted to `advanceJobToActive` and BOTH deposits
call it — the quote path no longer keeps its own copy. The only difference
between them is how each finds its job: a quote deposit through
`payment.quoteId` → `quote.workRequestId`, a junk deposit through
`estimate.workRequestId`. The note on that function insists there be one
answer to "is this job active", and adding a second keyed off estimates would
have been exactly that.

Order matters and is asserted: the estimate is stamped before the activation is
attempted, so a failure leaves a paid deposit on a pending job — visible —
rather than losing the payment. An estimate priced before the conversion
existed has no job behind it, and that is logged rather than passed over.

### 4. Two schedules that do not know about each other

The estimate books its own slot and stamps `scheduledFor`. The job has crew
appointments. Both write `appointment:` keys.

**DONE.** Eric: *"4 needs intergration"*.

Most of it fell out of seams 2 and 3 rather than needing new machinery.
`appointmentsForJob` already matches on `workRequestId || estimateId ||
jobId`, so a slot appointment carrying the job id appears on the board, and
`jobNeedsCrew` stops flagging a job that has somebody booked. And
`boardJobView().active` requires `approved` — which is what the deposit now
sets, so a junk job reaches the board at all.

What remained was the one record that went stale. The customer's portal reads
the estimate's `scheduledFor`; the office reads appointments. Moving a crew
left the customer looking at the slot they picked last week — two answers to
"when are you coming", with the wrong one facing the customer.

So booking a crew now writes the earliest booked day back onto the estimate,
stamped `setBy: 'office-crew-booking'`. **One direction only:** a slot the
customer picked is a preference, a crew with a named person on a named day is a
commitment somebody made, so the office's booking is the truth and nothing
reads `scheduledFor` back out to decide a day. Recording a day that has
already gone updates nothing — a day already worked is not a day to expect
anybody.

## What was done

All four, with tests — `tests/junkFlowSeams.test.ts`.

The tests read source deliberately. Every one of these faults was a field never
written, a record never created, or two records disagreeing; none is visible
from a pure function, and the lesson of 2026-12-02 twice over is that code can
be correct and unreachable.

## What is deliberately not in this rebuild

- **No new store.** Every fix writes through the existing single writer for its
  record — `persistWorkRequest`, `pipelineItemFrom`.
- **No re-estimating.** The photo price is the price; spending a second takeoff
  to produce a different number is the fault this flow kept producing.
- **No numbered quote from a customer action.** `quotes.tsx` keeps the series
  behind `requireQuoteStaff`; the draft is how Eric opens it already priced.
