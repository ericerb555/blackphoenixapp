# A job tracker you can actually put hours and receipts into

Eric, 2026-12-01: *"is there a place that i can pull up a job tracker and add
hours and reciepts? if not i need a way to access this to make changes and
track it. then after that we will need to add our bank account and credit cards
for tracking purposes"*.

## THE SHORT ANSWER: THE SCREENS EXIST AND NOTHING CAN BE ENTERED

Two of them, in fact, and they overlap:

| Screen | Route | Linked from |
|---|---|---|
| `JobTrackingHub` | `job-tracking-hub` | Command Center, and six Unified Dashboard modules |
| `JobFinancialTracker` | `job-financial-tracker` | Owners Dashboard, `ProjectsNew` |

Both read the same `jobFinancialService`. Both render hours and purchases. And
`addTimeEntry` / `addPurchase` — which the service already implements — have
**zero callers in the whole codebase**. They are read-only views of data that
nothing can enter.

## WHAT IS ALREADY RIGHT, SO NOBODY REBUILDS IT

- **The storage is server-backed**, despite looking otherwise. `write()` is
  write-through: `localStorage` as a synchronous cache, then a mirror to
  `POST /job-financials/kv`; `hydrateFromServer()` pulls the snapshot back and
  both pages call it on load. Data survives a browser and follows a person
  between devices.
- **Those two routes are staff-only and key-confined.** `job-financials.tsx`
  says why at length: unmounted, they were a skeleton key over the company's
  job costing — every job's labour, purchases and margins readable and writable
  by any signed-in portal account. Do not loosen them.
- **The data model is the right shape.** `TimeEntry` carries hours, rate,
  employee, and labor/overtime/travel. `PurchaseEntry` carries vendor, cost,
  `receiptUrl`, invoice number, payment method and who paid.

## THE DEFECTS, WORST FIRST

### J1 — nothing can be added · **the whole complaint**

No form, no button, no call site. Both screens list entries that can only have
arrived from a seed or a hand-written KV write.

**The fix.** One entry form, used by both screens, calling the service methods
that already exist. Hours and purchases are different enough to be two forms
behind one button.

### J2 — the hub tracks a job that does not exist

`JobTrackingHub.tsx:26` hardcodes `useState<string>('job_1')` and `:43` loads
financials for the literal `'job_1'`. Real jobs are `job_<uuid>` (`jobs.tsx`) and
work requests are `wr:<id>`. So the Financials tab opens on a placeholder, and
every number on it is about nothing.

### J3 — two screens for one job, which is how the pricing mess happened

`JobFinancialTracker` and the hub's `job-financial` tab show the same data from
the same service, reached from different dashboards. The same duplication that
Phase 4 of `tasks/pricing-in-one-place.md` is currently collapsing. Pick the hub
— it is the one the Command Center and six dashboard modules already point at —
and make the other a pointer.

### J4 — `receiptUrl` is a bare URL with no way to get a photo into it

The field is a string. A receipt is a photograph taken on a phone at a trade
counter. `image-upload.tsx` and the HEIC conversion path already exist and are
what the rest of the app uses; the form should put the photo through that and
store the resulting URL, not ask anybody to paste one.

### J5 — the tracker's jobs are not the company's jobs

`jobFinancialService.getAllJobs()` is its own list. The job a crew is booked on
is a **work request** (`wr:<id>`, the record `markJobActiveFromDeposit` and the
crew booking both move), with a `job:<uuid>` stub beside it. Three id spaces for
one thing. Until the tracker keys on the work request, hours logged against a
job will not reach the job that is scheduled, invoiced or quoted.

**This is the one with a decision in it** — see below.

### J6 — `job-financial-tracker` is not in the admin route list

`App.tsx:925` refuses listed routes to non-admin accounts. This route is absent,
so the page shell opens for anyone signed in. The server is staff-only so no
figures load, but the screen should not open at all.

## THE ORDER

1. **J2 and J6** — delete a hardcoded id, add a route to a list. Minutes each,
   and J2 makes the Financials tab show a real job for the first time.
2. **J1, hours.** The entry form, the hours half, against a job picked from the
   real list. This is the complaint, answered.
3. **J1, purchases + J4.** The same form's second half, with the receipt photo
   going through the existing upload path.
4. **J3.** `JobFinancialTracker` becomes a pointer at the hub.
5. **J5.** Key the tracker on the work request. Deliberately last: it is a data
   decision, and steps 1-4 are useful whichever way it goes.

## WHAT ERIC HAS TO DECIDE

- **Which record is "the job"?** The work request is the truth everywhere else —
  it carries the status the dashboard counts, the crew booking and the quote.
  The `job:` stubs carry no status and are read by nothing
  (`markJobActiveFromDeposit` says so). Recommendation: key hours and receipts to
  the **work request**, and leave `job:` as provenance.
- **Who may log hours?** Staff-only today. A crew logging its own hours from a
  phone is a different and larger question — it touches the employee portal and
  payroll — and is not in this scope.

## BANK ACCOUNTS AND CARDS — WHERE IT PLUGS IN, NOT BUILT HERE

Deliberately a separate phase, because it is a different risk class: it touches
financial credentials and is the kind of thing that must not be bolted onto a
form.

What already exists and must not be duplicated: `stripeAccounts.ts`, the
payments reconcile tick (`/payments/cron-reconcile`), and a reconciliation
summary that already counts matched and unmatched transactions.

What it would attach to: `PurchaseEntry` already carries `paymentMethod` and
`paidBy`. A card or account record would be the thing those two name, so a
receipt entered in step 3 is already half of a reconciled transaction.

The decision to make first is whether this is **manual** (a list of accounts and
cards you record against, reconciled by eye) or a **feed** (Plaid or similar,
which is credentials, consent, and a vendor). Manual is a week of nobody's
banking being at risk; a feed is a different conversation. Nothing here should
start until the hours and receipts above actually work, because a reconciliation
against an empty ledger proves nothing.

## J7 — seeing a job at ANY stage, which is why J5 moves up the list

Eric, 2026-12-01: *"we should also have a tab on our side to see the job tracker
at any stage it is in"*.

The hub's Active Jobs tab lists whatever `jobFinancialService.getAllJobs()`
returns, with a `status` of `active | completed | on-hold | cancelled`. That is
the tracker's own four-state field, and it is not where a job's stage actually
lives.

The stages the office thinks in are on two other records:

- `wr:<id>.status` — `pending`, `approved`, `assigned`, `in-progress`,
  `completed`, `closed`. This is the one the dashboard's "active jobs" figure
  counts and the one a deposit and a crew booking move.
- `pipeline_<wr>.stage` — `quote-draft`, `quote-approved`, and the rest of the
  pipeline's own vocabulary. Michael's reads `quote-approved`.

So a stage filter built over the tracker's list today would filter a list that
does not contain the jobs Eric means, by a field that is not the stage he is
asking about. **This is J5 wearing a different hat**: until hours and receipts
key on the work request, "show me every job at any stage" has nothing to read.

**The order this implies.** J5 stops being last. Once the tracker keys on the
work request, the stage filter is a `<select>` over statuses that already exist
and already move on their own — no new state, no new vocabulary.

**What not to do:** add a fifth status field to the tracker and sync it. Three
answers to "what stage is this job at" is the shape of the two-field approval
bug fixed on the quote this same day.
