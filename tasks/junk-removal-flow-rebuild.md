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

**Left for Eric to decide, not fixed here**, because it changes what a $20
payment does: whether a junk deposit should activate the job the way a
construction deposit does, or whether junk jobs become active when he schedules
them. Both are defensible and it is a money decision.

### 4. Two schedules that do not know about each other

The estimate books its own slot and stamps `scheduledFor`. The job has crew
appointments. Both write `appointment:` keys, in different shapes. Fixing seam
2 makes them point at the same job, which is the precondition for ever
reconciling them — but "which of these two is the schedule" is still unanswered,
and the honest answer is probably that the estimate slot is a customer's
preference and the crew appointment is the commitment.

## What was done

Seams 1 and 2, with tests. Seam 3 is Eric's call and seam 4 depends on it.

## What is deliberately not in this rebuild

- **No new store.** Every fix writes through the existing single writer for its
  record — `persistWorkRequest`, `pipelineItemFrom`.
- **No re-estimating.** The photo price is the price; spending a second takeoff
  to produce a different number is the fault this flow kept producing.
- **No numbered quote from a customer action.** `quotes.tsx` keeps the series
  behind `requireQuoteStaff`; the draft is how Eric opens it already priced.
