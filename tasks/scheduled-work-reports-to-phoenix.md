# PLAN — scheduled work reports to the main agent

Eric, 2026-12-06, after finding the Exchange had been failing hourly for weeks
unnoticed: *"dont we have a ai assistant looking over this?"* and
*"they should be reporting to the main agent"*.

They should, and they do not. This is how to make them.

## The trap this plan exists to avoid

`cron.job_run_details` already records every scheduled run. It is the obvious
place to build a watcher, and it is **wrong**:

```
exchange-upkeep   541 runs recorded   541 succeeded   0 other
exchange:upkeep:runs (the job's own log)   60 runs   0 succeeded
```

Both are accurate. The cron command is `select net.http_post(...)`, and pg_net
is asynchronous — it queues the request and returns. pg_cron therefore records
success for **dispatching** the work, never for the work. Every one of the
eleven jobs shows 100% success, including the one that has not done its job
since October.

**So a watcher must never read pg_cron status as health.** Anything built on it
would be a green light wired to nothing — worse than no watcher, because
somebody would trust it.

## The pattern already exists, for AI

`agentRegistry.ts` is the right shape and its header already argues the case:
*"an agent that never runs does not appear, and never running is exactly the
condition worth knowing about."* It declares 19 agents, `ai_call_log` records
what actually ran, and `reconcile()` puts them side by side. It caught two
agents failing silently on 2026-11-11.

Scheduled work has the declaration and the ledger missing. That is the whole
gap.

## Three pieces

### 1. A declared registry of scheduled work

`scheduledRegistry.ts`, beside `agentRegistry.ts`, same spirit:

```ts
{
  job: 'exchange-upkeep',
  label: 'Compile the next Exchange town',
  schedule: '7 * * * *',
  /** How long before silence is a fault. Not the schedule — the patience. */
  staleAfterHours: 3,
  /** What a healthy run leaves behind, so "it ran" can be checked. */
  evidence: 'exchange:upkeep:runs',
  owner: 'exchange',
}
```

Declared, not discovered — for the reason the agent registry gives. A job that
stops being scheduled at all must still appear, because disappearing is the
failure that hides best.

### 2. A run ledger each job writes itself

`scheduled_run_log`, modelled on `ai_call_log`: job, started_at, finished_at,
outcome, error, summary. **The job writes it, not pg_cron**, because only the
job knows whether the work happened.

`exchange-upkeep` already does this in its own private shape
(`exchange:upkeep:runs`, capped at `RUN_HISTORY` ≈ 2.5 days). That is why the
exact date it broke cannot be recovered. One shared ledger with real retention
replaces eleven private ones.

### 3. `reconcile()` for schedules, reported to Phoenix

Same function shape as the agent one, answering three questions:

- **declared and silent** — nothing in the ledger inside `staleAfterHours`
- **declared and failing** — running, outcome not ok (the Exchange, today)
- **in the ledger and undeclared** — drift, exactly as `receipt-reader`,
  `phoenix-web` and `design-assistant` are drifting on the AI side today

## Reporting to the main agent — what Eric asked for

**Phoenix is where it lands.** `phoenix-chat.tsx:317` already calls the agent
`reconcile()`, so the shape is proven: the schedule report goes in beside it
and Phoenix can answer "what is broken" about agents and scheduled work in one
reply.

**But asking is not enough, and that is the actual lesson of this week.** The
agent watcher exists, works, and did not help — because `reconcile()` is only
invoked from `phoenix-chat`, Phoenix last ran on 19 November, and nothing
pushes. The Exchange failed roughly 1,400 times unnoticed.

So the report goes **two** places:

1. **Phoenix**, for "tell me what is wrong" — the asked path.
2. **`attentionItems.ts`**, for the unasked path. That feed already watches
   stuck payments, drifted quote schedules and failed mail, and it is the one
   Eric actually looks at. A job that has not succeeded inside its patience
   window becomes an item there, like anything else that needs him.

[[automation-needs-a-report-and-a-way-to-ask]] is Eric's own rule — anything
running autonomously needs a place he can review what it did. Today eleven
jobs run autonomously and there is no such place.

## Order of work

1. `scheduledRegistry.ts` + tests — pure, declares all eleven.
2. `scheduled_run_log` table + a tiny helper the jobs call.
3. Convert `exchange-upkeep` first, because it is the one known to fail — a
   watcher whose first subject is already broken proves itself immediately.
4. `reconcile()` for schedules + tests, including the pg_cron trap as an
   explicit assertion: **a job that pg_cron calls succeeded, but whose ledger
   says otherwise, must report as failing.**
5. Into `attentionItems`.
6. Into Phoenix beside the agent report.
7. Convert the remaining ten jobs.

Steps 1–5 deliver the value. 6 and 7 are completion.

## What this does not do

It does not fix the Exchange's Overpass problem — see the entry in
[[found-not-fixed]]. It makes that problem *visible*, which is the thing that
was missing. Fixing a data source nobody is watching only works until the next
time it breaks.

## Also queued, not part of this

**Employee email on `theblackphoenixcompany.com`.** Eric bought the domain and
wants staff addresses on it. Explicitly deferred: *"dp this after our project
now"*. Worth noting now because the domain is already carrying mail —
`team@send.theblackphoenixcompany.com` is the verified Resend sender, per the
server's own `/health`, and [[all-email-shares-one-from-address]] records that
one unverified domain takes out every send silently. So adding mailboxes has to
be planned around a sending setup that already works, not beside it.
