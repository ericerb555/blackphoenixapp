# PLAN — the fortnight, broken down per person

Eric, 2026-12-13: *"now the time should also break down per person so i can see
and approve before a payroll screen"*.

## What is already there

`GET /pay-periods/:start` already returns `employees[]`, and every row already
carries `shifts[]` -- id, day, totalHours, allocatedHours, unallocatedHours,
approved, submittedToPayroll, needsReview. The screen collapses all of it into
one line per person:

    Codey Parsons            16h · 2 shifts · 8h approved

So this is mostly a SCREEN change. Two things are genuinely missing: which
JOBS the hours went to, and a way to approve one person without approving the
whole fortnight.

`workRequestTitle` and `workRequestCustomer` already exist in
`time-tracking.tsx` for naming a job, and `allWorkRequests()` is already
loaded by other routes. Nothing new is needed to name anything.

## 1. The breakdown — what each day went to

`summarisePayPeriod` gains, per shift, the job lines behind it: each
allocation resolved to `{ jobId, title, customer, hours }`. The work requests
are fetched ONCE per request and handed in, not looked up per shift -- a
fortnight of five people is sixty-odd shifts and that would be sixty scans of
the same list.

Hours on no job get an explicit line of their own rather than being left to
arithmetic. "14h, of which 6h on no job" is the thing Eric needs to see before
approving; a total that quietly disagrees with the job lines underneath it is
how an unsplit day gets approved.

- [x] 1a. `jobLinesFor(entry, requestsById)` — allocations resolved to names,
      plus an explicit unassigned line when the split does not reach the total.
- [x] 1b. `summarisePayPeriod` takes the request map and puts the lines on
      each shift.

## 2. Approving one person

`POST /pay-periods/:start/employees/:employeeId/approve`, admin only.

Same rule as the fortnight, scoped to a person: refuses that person's WHOLE
set while any of their shifts is held or unsplit, naming the day. Otherwise
every payable shift of theirs goes through `approveOneEntry` -- the same
function the single-shift button and the fortnight both call.

It does not touch anybody else's hours, and it does not create a payroll run.

- [x] 2a. The route, reusing `entriesInPayPeriod` and `approveOneEntry`.
- [x] 2b. `summarisePayPeriod` says per person whether they are
      `readyToApprove`, so the button is disabled by the server's own answer
      rather than the screen guessing.

## 3. The run follows the hours, however they were approved

Approving the fortnight marks its run approved. If Eric instead approves five
people one at a time, the fortnight ends up just as approved and nothing
should have to be pressed again to say so.

So: after any approval -- per person or whole period -- if nothing payable is
left in the fortnight, the run is marked approved. One rule, stated once: **a
fortnight is approved when nothing in it is waiting.**

- [x] 3a. The per-person route marks the run approved when it empties the
      fortnight; `markRunApproved` already refuses to move a run backwards, so
      a paid fortnight is untouched.

## 4. The screen

Each person's row gains a chevron. Expanded, it shows their days:

    Mon 7 Dec      8h    Kitchen refit · the Harpers        approved
    Tue 8 Dec      6h    Deck rebuild · M. Alves            waiting
                   2h    not on a job yet                   <- amber
    Wed 9 Dec      9h    (clock closed this one at 16h)     held

and an "Approve Codey's hours" button, enabled on that person's own
`readyToApprove`. The whole-fortnight button stays exactly as it is, above.

- [x] 4a. Expandable person rows with the day and job breakdown.
- [x] 4b. Per-person approve, with the refusals shown against the day.
- [x] 4c. Collapsed by default — five people expanded is a wall, and the
      summary line is what Eric reads first.

## 5. Tests

- [x] 5a. Job lines name the job and its customer; unallocated hours get their
      own line; a shift split across two jobs shows both.
- [x] 5b. Approving one person leaves everybody else's hours alone.
- [x] 5c. One person's held shift refuses only that person, not the fortnight.
- [x] 5d. Approving the last waiting person marks the run approved, and a paid
      run is not moved by it.

## Not in this

- No change to how an employee enters or submits time.
- No new approval authority: still admin-only, still `approveOneEntry`.
- The per-shift Approve button on the shift list below stays.

## 6. Quoted and approved jobs are attachable, and attaching promotes them

Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
attach hours too"*, then *"this should move them to billable and active"*.

### What production says, because the obvious build would have shipped empty

**"Quoted" is not a status.** Work requests carry `pending` (6), `assigned`
(1) and `approved` (1) — nothing anywhere says `quoted`. The quoted work is
13 `pipeline_<id>` items at stage `quote-draft` or `quote-approved`: Kitchen
renovation, Closet remodel, Master bad remodel, Blow Drying Area and color
area rebuild, Add Gate with a lock off top deck, 2o Lowell, Painting/Flooring
for Jessica, four Junk & demolition removals, and two AUDIT test rows.

Filtering on `status === 'quoted'` would have produced a picker with nothing
in it, which is the "feature with zero rows" failure written down in
CLAUDE.md.

**Five of the thirteen have no work request at all** — Add Gate, Blow Drying
Area, Closet remodel, Master bad remodel, and Painting/Flooring for Jessica.
Hours bill to a work order, which `cleanAllocations` resolves out of
`allWorkRequests()`, so those five are refused today with "not assigned to
you".

### What already exists, and is therefore not being rebuilt

| piece | where |
|---|---|
| moving a job to active, forward-only, landing on `approved`, moving the pipeline stage with it | `index.tsx` `advanceJobToActive` |
| the deposit calling it | `index.tsx` `markJobActiveFromDeposit` |
| writing a work request through one door | `workRequests.ts` `persistWorkRequest` |
| building a work request out of an estimate | `estimateToRequest.ts` `workRequestFromEstimate` |
| attaching hours to a job, with over-allocation and permission refusals | `PATCH /entries/:id/allocations` and `cleanAllocations` |

So the hours still go through the allocations route. Nothing new writes time.

### The change

- [x] 6a. **Extract `advanceJobToActive` into `jobActivation.ts`**, with
      `ACTIVE_OR_LATER`, and point `index.tsx` at it — body removed, not
      copied. It has to move because it lives in `index.tsx`, which
      `time-tracking.tsx` cannot import: index imports the time-tracking
      router, so reaching back would be a cycle. `persistWorkRequest` is
      already importable.
- [x] 6b. **`GET /billable-jobs`** (admin): work requests at
      `ACTIVE_JOB_STATUSES`, PLUS pipeline items at a quoted stage, each
      tagged `quoted` or `active` with its title and customer. One named set
      for "a stage that may carry hours", beside `ACTIVE_JOB_STATUSES` rather
      than a second opinion about it.
- [x] 6c. **Attaching hours promotes the job.** On an allocation naming a
      quoted job: if it has a work request, `advanceJobToActive(id,
      { activatedBy: 'hours' })`; if it has none, build one from the pipeline
      item first — title, customer, and the id already in the pipeline key, so
      the quote, the job and the hours share one identity — then activate it.
- [x] 6d. The picker says which jobs are quoted, and that choosing one will
      make it active. A promotion Eric cannot see coming is a promotion he
      will not trust.

### What this bypasses, said plainly

A job becomes active today when a DEPOSIT settles. This makes attaching hours
a second way in, by Eric's instruction — so `activatedBy: 'hours'` is stamped
on the record and the two remain tellable apart. `advanceJobToActive` is
forward-only, so nothing already active, paid or closed is moved by it.

Both writes happen only on Eric's own deliberate act of attaching hours to a
named job. Never in bulk, never on a read, never on a schedule.

### Two things left alone, deliberately

- **The crew's own job list stays narrow.** Eric, 2026-12-05: *"scope it to
  jobs assigned to me"*, after `/my-work-orders` showed eight "work orders",
  seven of them `pending` and belonging to nobody. Only the ADMIN picker on
  this screen widens.
- **The two AUDIT test rows will appear in the picker.** Filtering by title
  would be guesswork about which records are real, and they are real records.
  Better that Eric sees and deletes them than that a rule hides rows.

- [x] 6e. Tests: a quoted pipeline item appears in the list and an active work
      request does too; a job with no work request gets one built with the
      pipeline's id; attaching hours activates a quoted job and leaves a
      `completed` one alone; the crew route's status filter is unchanged.

## Review

All items done. Four commits on `session/biweekly-approvals`, the last two
being this work. **Nothing is deployed or merged** — still behind
`npm run deploy:server`, which the permission classifier refuses.

### What Eric can now do that he could not this morning

Open a fortnight, expand a person, and see their days — each day's hours, the
jobs those hours went to with the customer against them, and anything sitting
on no job as its own amber line. Put hours on any quoted or approved job from
that same row, which makes a quoted job live. Approve that person on their
own, or the whole fortnight at once.

### The finding that shaped it

**"Quoted" is not a status.** Production holds work requests at `pending` (6),
`assigned` (1) and `approved` (1); nothing anywhere says quoted. The quoted
work is 13 `pipeline_<id>` records at `quote-draft` or `quote-approved`.
Filtering on `status === 'quoted'` — the obvious implementation — would have
shipped an empty picker that looked like a working feature, which is the
"built and never run" failure CLAUDE.md is about.

Five of those thirteen have no work request at all, so hours could not be
billed to them. Attaching hours now builds the job record from the quote,
carrying the pipeline's own id so the quote, the job and the hours share one
identity.

### Decisions worth remembering

- **No stage allowlist.** Every pipeline stage is at or past `quote-draft`, so
  the record existing IS the answer. A list of stage names would need keeping
  in step with the pipeline for ever.
- **A job line's title comes off the allocation**, where `cleanAllocations`
  stamped it when the split was made. A job renamed since must not rewrite
  what Eric approved. The customer is resolved live, because that is a fact
  about the job rather than about the booking.
- **No contact email on a job record built from a quote.**
  `ownsWorkRequest` grants portal access on an email match, so copying one
  would hand whoever owns that address the customer's job.
  `estimateToRequest.ts` makes the same omission for the same reason.
- **Promotion happens after the hours are written**, never before, so a split
  the server then refuses cannot leave a quote promoted behind it.
- **Readiness is decided server-side, per person**, so the button reflects what
  the route will do rather than the screen's guess — the difference between a
  disabled button and one that 403s.
- **A fortnight is approved when nothing in it is waiting**, whether that came
  from one press or five. Decided on a re-read, and `markRunApproved` stays
  forward-only so a paid fortnight is not disturbed.
- **The crew's own job list was NOT widened.** Eric, 2026-12-05: *"scope it to
  jobs assigned to me"*. Two audiences, two lists; a test asserts the admin
  guard still precedes the widening.

### Left alone, on purpose

- The two AUDIT test rows (*"please ignore / delete"*) appear in the picker.
  Filtering by title would be guesswork about which records are real.
- The `_anonymous` kv orphans, ~1.7 MB. Eric's call.
- Per-person writes to the roster, still on `found-not-fixed.md`.

### Worth checking in the running app once this deploys

The picker and the promotion have never run against production data. The first
thing to try is a quoted job with no work request — Closet remodel or Master
bad remodel — because that is the path that creates a record rather than
moving one, and it is the one worth seeing work before it matters.

_(to be filled in when the items are done)_
