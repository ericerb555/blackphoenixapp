# Two buttons on a junk estimate: open the quote editor, or invoice it — BUILT 2026-12-08

Eric, 2026-12-08: *"can we add a button to allow me to covert a estimate to an
invoice or into the quote editor?"* — after a $393 junk job he did and was paid
for in cash, with nowhere in the junk section to put it.

**Both halves already exist server-side. Neither has a button.**

## What already exists

| piece | where | state |
|---|---|---|
| estimate → work request + `quote_draft:<wr>` + `pipeline_<wr>` + back-link | `openJobForEstimate()`, `trash-estimator.tsx:1187` | **written and working** — but only reachable from `POST /estimates/:id/ask-us-to-confirm`, which is the *customer's* action |
| the pipeline record the quote editor reads | `pipelineItemFrom()` via the same helper | yes — `quote-editor-reads-the-pipeline-record` |
| deep link into the pipeline | `localStorage.pipeline_open_item` + navigate, set by `AdminAlertsPanel.tsx:391` | yes, but it opens the **Project Details** modal on the submission tab, not the editor |
| raise an invoice if none exists, then record cash | `RecordPaymentDialog.ensureInvoice()` → `POST /invoices`, then `POST /invoices/:id/record-payment` | yes — the only path that stores amount + method + date + reference and derives status from the arithmetic |
| invoice attaches to the same job | `POST /invoices` reads `workRequestId`/`work_request_id` and resolves through `ensureJobId` with parent `wr:<id>` | yes — [[one-job-id-across-every-entry-point]] |

So this is wiring, not building. **No new estimator, no second payment path, no
second invoice arithmetic.**

## Button 1 — "Open in quote editor"

1. **New route** `POST /trash-estimator/estimates/:id/open-job`, admin only
   (`isTrustedAdmin`, as the other staff routes in that file). It calls the
   existing `openJobForEstimate(estimate)` and returns `{ workRequestId }`;
   when the estimate already carries one it returns that instead. The helper
   returns `null` on an estimate with no reachable contact — surface its reason
   rather than inventing one.
2. **Client**: `localStorage.setItem('pipeline_open_item', wrId)` then navigate
   to `unified-project-pipeline`, exactly as `AdminAlertsPanel` does.
3. **One small extension** so it lands where he asked: a companion flag
   (`pipeline_open_editor`) read in the existing auto-open effect
   (`UnifiedProjectPipeline.tsx:930`), which opens the quote editor instead of
   the details modal. One `if` inside an effect that already guards against
   firing over an open editor.
4. `JunkEstimatesPanel` currently takes **no props**; it needs `onNavigate`
   passed from `OwnersDashboard.tsx:1064`, which already holds one.

## Button 2 — "Invoice & record payment"

1. Opens the job first (the same route as button 1) when the estimate has no
   `workRequestId`, so the invoice is not an orphan document.
2. Then renders the existing **`RecordPaymentDialog`** with a `PayableDoc` built
   from the estimate: customer name and email, the total, and one line item
   (`Junk & demo removal — <address>`). The dialog's `ensureInvoice` raises the
   invoice when none exists and then posts the payment.
3. **One additive field** on `PayableDoc`: `workRequestId`, threaded into the
   `POST /invoices` body it already sends. Without it the invoice opens a job of
   its own beside the one the estimate already has.
4. The amount stays **editable in the dialog** and defaults to the estimate
   total. The collected figure and the quoted figure are not the same thing —
   $393 cash against a quoted number is the normal case, and the dialog already
   refuses an overpayment rather than clamping it.
5. **Close the estimate out.** `POST /trash-estimator/estimates/:id/settled`
   taking `{ invoiceId }`, stamping `status: "completed"`, `settledAt`,
   `invoiceId`. Without this the junk queue still shows a finished job as
   *scheduled* and `JunkPricerActivityPanel` never learns it earned anything —
   which is the gap found on 2026-12-07.

## Notes

- **Live data.** Every write here is a *new* record (work request, pipeline
  item, invoice, payment) except two stamps on the estimate itself —
  `workRequestId`, which is the field built for it, and `status`. No existing
  customer quote or job is edited.
- Cash is staff-only by construction: `record-payment` is behind
  `financialActor` + admin, and it keeps who recorded it, when, and against
  what reference, because offline money has no processor record behind it.
- Scope deliberately excludes: changing the rates screen (it holds costs, by
  design), any bulk action, and quoted-vs-actual reporting — that is its own
  job, and this is what starts collecting the data for it.

## Verification

`npm run precommit` (typecheck + the `invoiceDraft` tests that pin the invoice
sum). The end-to-end check is one of Eric's own estimates, run by him or with
his say-so, because the only real test writes a real invoice.

---

# BUILT, 2026-12-08

Both buttons are on every junk estimate card — the waiting queue and the booked
list. Nothing was duplicated: the server already knew how to do both halves.

## What was added

| file | change |
|---|---|
| `trash-estimator.tsx` | `POST /estimates/:id/open-job` (admin) calling the existing `openJobForEstimate`, idempotent — an estimate that already has a job gets its id back rather than an error; `POST /estimates/:id/settled`, which reads the invoice itself and only stamps `completed` when the balance is actually clear; `payableFor()`, which resolves the billable figure server-side |
| `JunkEstimatesPanel.tsx` | the two buttons, the payment dialog, an email field for a lead that only left a phone number, and the invoice number shown on the card once it exists |
| `RecordPaymentDialog.tsx` | one optional `workRequestId`, passed into the `POST /invoices` body so the invoice lands on the job that already exists |
| `UnifiedProjectPipeline.tsx` | a second deep-link key, `pipeline_open_editor`, so the link opens the quote editor rather than the submission modal |
| `OwnersDashboard.tsx` | passes its `onNavigate` to the panel |

## The figure, and why it is not the one on the lines

`draftFromEstimate` already states the rule: *"the lines are the explanation
rather than the authority. Billing somebody a figure they were never shown is
the fault this whole area keeps producing."*

Checked against the live store while building: `est_1796389937984_0b369q` has
seven lines summing to **392.93** against a `cost.likely` of **392.87**. Six
cents, and the lines are the higher of the two. So `payableFor` bills the
headline the customer was shown, except where a discount applies — a discounted
customer is shown `applyEstimateDiscount`'s own total, so that is what they owe.

The discount is resolved on the server for the reason the staff list is
undiscounted in the first place: the office looks at what a job is worth, and a
figure lifted off that screen would bill a subscriber a price they were never
quoted.

## What the live store said about the queue (read-only)

Eleven estimates. **None has ever been invoiced.** The $393 job is
`est_1796389937984_0b369q`, 4 December, status `confirmation-requested`, already
carrying job `wr_1796390154070_75b6aa` — so it sits in the waiting queue where
the buttons now are, and `open-job` will hand back the job it already has.

It is an anonymous lead: `customerEmail` is empty and the contact is a name,
phone and email under `anonContact`. That is the case the email field exists
for — `POST /invoices` refuses to issue without a recipient, and a draft invoice
cannot take a payment (`record-payment` answers *"issue this invoice before
recording a payment against it"*).

Four older `needs-visit` estimates have never asked for confirmation, so they
appear in neither list. Not changed: adding a third bucket for them was not
asked for, and `JunkPricerActivityPanel` already lists everything the pricer has
done.

## Checks

- `npm run precommit`: 5,534 tests pass, imports ok, typecheck **app 275 /
  server 82 / harness 0 — exactly at baseline**, so this added no findings.
- `npm run smoke -- --only owners-dashboard,unified-project-pipeline` — both
  render, 0 threw.
- The full sweep reported one page that did not report, named in neither run of
  the condensed output; the two pages this change touches both render on their
  own. See the heavy-page starvation note in `scripts/smoke.mjs`.
- **Not tested end to end**: the only real test raises a real invoice against a
  real customer, which is Eric's to run.
