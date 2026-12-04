# Dead, duplicated and unreachable — audit, 2026-12-03

Eric: *"lets do a audit and cleean out all unneeded things and dead features or
rebuilt and used"*.

This is deliberately NOT a repeat of `docs/audit-2026-11/`. That one covered
security, broken buttons and dead-end workflows, and its remediation batches
are largely done. This looks for a different thing: features that exist twice,
features nothing reaches, and code that survived the thing it was written for.

Nothing has been deleted. Everything below is a finding with the evidence that
produced it, because deleting on a heuristic is how a working feature
disappears.

## What is already clean — measured, not assumed

Worth stating first so the list below is not read as decay.

- **199 page components, 0 orphans.** Every page is either in the route map or
  rendered by something that is. Checked by matching `pages/<Name>` imports in
  `routes.tsx` and then by reference for the four that were not.
- **0 buttons whose whole action is a toast.** The November audit's C1 bucket —
  "the whole handler is a message" — is genuinely cleaned up.
- **1 dead submit handler in the entire app** (below). That is the residue of a
  bucket that was once 35.

## A. Dead — reachable, looks like it works, does nothing

**A1. "Schedule New Job" saves nothing.** `MasterScheduling.tsx:2324`.

    const handleSubmit = (e) => {
      e.preventDefault();
      toast.success('Job created and scheduled successfully!');
      onClose();
    };

That is the whole handler. Title, customer, start date, end date, hours, crew,
value — all discarded, and the user is told the job was created and scheduled.
Worse than a missing feature: it answers the question "can I create a job here"
with yes.

*Fix or remove. If jobs are created from the pipeline and the work board now,
removing the form is the smaller change and the honest one.*

**A2. Two tabs that are signposts, not screens.** `JobTrackingHub.tsx` —
`master-schedule` and `service-schedule` each render an icon, a sentence and a
button that navigates elsewhere. They cost a tab each in a seven-tab bar and
answer nothing where they sit.

*Either fold them into links, or move the real content in. The Service
Schedule tab is where Eric went looking for Steps on 2026-12-03 and found a
stub.*

## B. Duplicated — two systems, one job

**B1. A job has two hour ledgers, and they do not agree.**

    time_entry_history:<emp>:<date>:<id>   the punch clock; allocations per job
    jobfin:time_entries_<jobId>            typed into Job Detail by hand

Nothing in `job-financials` reads allocations and nothing in `time-tracking`
writes to `jobfin:`. Michael's job carries rows in both. So the same hours can
be entered twice and counted twice, or entered once and seen by only half the
app. The new tracker reads the punch clock; Job Detail's cost view reads the
manual rows.

*The highest-value cleanup on this list. One ledger, with the manual entry kept
for work the clock never saw.*

**B2. Two dashboards.** `CommandCenterHome` is the default; the classic layout
survives behind `?classic=1`, deliberately, as an escape hatch. It is no longer
free: on 2026-12-03 a new Policies tab was built into the classic layout, was
unreachable on the screen anybody actually opens, and was only caught by
driving it in a browser. That is the §12 failure, caused by the duplicate.

*Not a deletion — it is a real escape hatch. But it needs a rule: anything new
goes in the command centre, and the classic layout is frozen.*

## C. Built, correct, and never connected

**C1. The quote-learning loop is open.** `proposeRate` and `varianceByTask` are
written and tested; the quote generator does not read them, so no proposal ever
reaches a quote. And `/work-orders/quoting-accuracy` takes the current
hours-per-unit as a query parameter — `Number(c.req.query('rate_' + v.key)) || 0`
— while `proposeRate` returns null when that is 0. So unless a caller already
knows every rate, it proposes nothing and reads as "nothing learned yet".

**C2. A signed change order cannot move a locked price.** The price lock is
enforced; change orders are signed by the customer; approving one never touches
`agreedTotal` or `paymentSchedule`. Planned in `tasks/todo.md`.

**C3. Receipts cannot be edited.** `addPurchase` and `deletePurchase` exist;
there is no update. Planned in `tasks/todo.md`; Eric has ruled they stay
editable at every stage.

## D. Needs triage, not deletion — 181 server routes with no caller

Of 914 server routes, **181 have no literal trace anywhere in `src/`** after
excluding the ones that are supposed to have none — webhooks, cron ticks,
`:token` portal routes, `test`/`seed`/`backfill` utilities.

**Treat that number as a worklist, not a verdict.** The detector matches path
segments against client source, so it over-reports any caller that builds a URL
from variables, and it cannot see a route called by another server module. A
spot check found `/entries/:id/allocations` in the first list and it is very
much in use.

*The worthwhile next step is classifying the 181 into: called dynamically /
called by another service / genuinely orphaned. That is an afternoon, and it
should produce a deletion list that can be defended line by line.*

## Suggested order

1. **A1** — delete or wire the job form. It actively misleads. Minutes.
2. **B1** — one hour ledger. Everything financial downstream is wrong until
   this is settled, including the tracker just built.
3. **C1** — close the query-parameter hole, so the learning loop can at least
   produce a proposal.
4. **A2** — fold the two stub tabs.
5. **D** — triage the 181, then delete with evidence.

**B2 is a rule, not a task**: new work goes in the command centre.

## Method, so this can be re-run

- Orphan pages: `pages/<Name>` imports absent from `routes.tsx`, then checked
  by reference.
- Dead handlers: bodies containing `preventDefault` and a success toast and no
  `fetch`/`await`/service/storage call.
- Toast-only controls: `onClick={() => toast.success(...)}`.
- Unused routes: every literal segment of a route path absent from client
  source, excluding the external-caller categories above.

The scripts were throwaway; the queries are written out here so the next person
does not have to invent them.
