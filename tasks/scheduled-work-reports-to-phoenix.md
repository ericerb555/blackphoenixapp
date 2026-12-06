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

1. [x] `scheduledRegistry.ts` + tests — pure, declares all eleven.
2. [x] `scheduled_run_log` table + a tiny helper the jobs call.
3. [x] Convert `exchange-upkeep` first, because it is the one known to fail — a
   watcher whose first subject is already broken proves itself immediately.
   **Written, not yet deployed**: `npm run deploy:server` is what makes it
   true, and until then the ledger stays empty.
4. [x] `reconcile()` for schedules + tests, including the pg_cron trap as an
   explicit assertion: **a job that pg_cron calls succeeded, but whose ledger
   says otherwise, must report as failing.**
5. [x] Into `attentionItems`, as `scheduled-jobs-not-working`.
6. [x] Into Phoenix beside the agent report, as the `scheduled_work` tool.
7. [x] Convert the remaining jobs — **all eleven now report**, by two routes:
   nine through `recordedCronRun` in the server, two wrapped in the database.

Steps 1–5 deliver the value. 6 and 7 are completion.

## What 1–5 turned up that the plan had not foreseen

**Ten green jobs would all have turned red at once.** `reconcile()` had no way
to tell "this job stopped reporting" from "this job was never asked to report",
and only the Exchange has been converted. Switching the feed on would have put
ten items in front of Eric about jobs that are all running perfectly — and a
feed that is wrong ten times on its first day is a feed nobody opens again,
which is the exact state this plan exists to leave behind.

So `DeclaredJob.writesLedger` declares whether a job has been converted, and an
unconverted one reports `unmonitored` rather than as a fault. It is not a way
of looking away: `coverage()` counts them and says "1 of 11 scheduled jobs
report what they did", which is the honest state of the rollout and is what
Phoenix should answer with in step 6. It is also self-correcting — a job marked
`false` that starts writing rows is judged by the normal rules from its first
row on, so a stale declaration cannot hide a real failure.

**The table existed in production and in no migration.** Applied by hand and
never written down, so a fresh database came up without the one table this
whole subsystem reads. `20261206120000_scheduled_run_log.sql` now records it as
read back from production on 2026-12-06, and adds the retention it did not
have: roughly 1,900 rows a day once all eleven report (`on-call-escalation`
alone is 1,440), against a table whose every read is "the last three days".

**That migration needs no approval after all, and it is now two files.**

Another session reached the same finding independently and pushed
`20261206180000_scheduled_run_log.sql` for the table, noting that retention was
deliberately left out because "a nightly prune is a scheduled job deleting
production rows and that is Eric's call". Right to leave it out, wrong about
the state of it: reading `cron.job` back showed `prune_scheduled_run_log`
already existing with a 90-day default and `log-retention-nightly` already
calling it as its fourth prune. Applied by hand, never written down — the same
omission that file exists to fix, one layer down.

So the duplicate table definition was deleted rather than kept beside theirs,
and what remains is
`20261206190000_scheduled_run_log_retention.sql` — the part their file names as
missing. Neither changes production: both only write down what this database
already does, so there is nothing to approve and nothing to test off production.
The stale note in 180000 has been corrected in place.

**90 days, not the 30 this plan first chose.** Production said 90 and 90 is the
better number: this table is the sibling of `ai_call_log`, which keeps 90, and
the two are asked "when did this start" in the same breath. Different memories
for the pair would leave an agent failure explicable for three months and a job
failure for one.

**The attention item has no route, on purpose.** No screen shows scheduled work
at all; this feed is the first place it has ever appeared. `attentionItems.ts`
has its own rule that a light with nowhere to go is a nag, and a link to a page
that does not mention schedules would be worse than the detail line, which at
least names the job and how many times it has failed. The route belongs in the
same change as the panel.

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

## Step 7, and the two jobs that cannot be converted this way

Nine of the eleven are HTTP calls into this server and now run inside
`recordedCronRun`:

| job | verdict beyond "it did not throw" |
|---|---|
| exchange-upkeep | `ok: false` is a failure — the original case |
| store-cron-tick | per-job `errors` inside a tick that returned normally |
| screening-invitation-expiry | a refund it could not issue, against a statutory clock |
| storage-backup-nightly | **zero objects indexed** |
| payments-reconcile-tick | `ok: false` only; one bad payment is not the clock's fault |
| on-call-escalation, autopilot-tick, compliance-expiry-reminders, store-watchdog | threw, or did not |

**The wrapper, not eight copies of a try/catch.** `recordedCronRun` is the one
place that decides what gets recorded, because the primitive has three ways to
get it wrong and all of them are silent: a missed `ok()` on one early return
makes a working job look dead for ever, a missed `failed()` in a catch makes a
broken one look healthy, and a ledger error escaping makes the watcher the
outage. exchange-upkeep's own bespoke wrapper was folded into it rather than
left beside it, so there is one way and not two.

### What the conversions turned up

**A verdict is not a boolean.** It returns `true` or the sentence explaining the
failure, because the ledger has an `error` column and the feed shows it. A
boolean would have recorded "it failed" and discarded the only useful half.

**Four jobs fail without throwing**, and each would have reported perfectly
healthy for ever. The storage backup is the one worth naming: a run that
indexes zero objects completes normally and looks identical to a good night.
This platform's buckets are never empty, so zero means lost credentials, the
wrong project, or an empty bucket list — and it is the one job whose failure is
otherwise discovered only when somebody needs the backup.

**A hand run must not answer a question about the clock.**
`compliance-expiry-reminders` can be run by an administrator as well as by the
scheduler. `reconcile()` asks "has this succeeded inside its patience window",
so a row written when a person pressed the button would mark the job healthy,
and a dead schedule would look alive for as long as somebody kept pressing. It
now records only when the scheduler's secret matched. **exchange-upkeep still
records hand runs** — inherited from the first conversion, and it wants the
same treatment.

**The watchdog finding a stopped clock is a SUCCESS.** `store-watchdog` takes no
verdict deliberately: it did exactly what it is for. Failing it would blame the
messenger and, worse, put the watchdog on the broken list while
`store-cron-tick` — the job actually at fault — sat there reporting its own
silence correctly.

**The row opens after the authorisation check, never before.** These routes are
reachable without a session and guard themselves with a shared secret. Opening
first would write a run for every rejected probe and record a 403 as the job
failing — and on `on-call-escalation`, which runs every minute, that would have
been the first thing switched off.

### The two in-database jobs — done, 2026-12-06, on Eric's go-ahead

*"yes do the last two."*

`query-perf-snapshot` was `select public.capture_query_perf()` and
`log-retention-nightly` four `select public.prune_*()` calls. They never reach
the server, so there was no handler to wrap. They are now wrapped IN THE
DATABASE — `run_query_perf_snapshot()` and `run_log_retention_nightly()`, with
a shared `scheduled_run_begin`/`scheduled_run_finish` pair holding the
open-before-the-work logic once. Both schedules point at the wrappers; same
expressions, same times. See
`20261206220000_in_database_jobs_write_the_ledger.sql`.

**The alternative was rejected on purpose.** For these two, and only these two,
`cron.job_run_details` genuinely tells the truth — the reason it lies about the
other nine is that `net.http_post` is asynchronous, so its success means "the
request was queued", and a plain `select` has no such gap. But a watcher that
believed pg_cron for SOME jobs would be one careless edit away from believing
it for all of them. `reconcile()` now needs no special case at all: it reads
the ledger, and a row is a row whoever wrote it.

**The one way these differ from the TypeScript wrapper: they do not re-raise.**
`recordedCronRun` re-throws after recording, so the HTTP response stays honest.
pg_cron runs each job in a SINGLE TRANSACTION, so raising here would roll back
the very row that recorded the failure — a perfectly invisible failure, this
subsystem's own fault reproduced by carelessness about transaction boundaries.
The wrappers catch, record, and return. pg_cron logs them as successful, which
costs nothing because nothing was ever entitled to believe it about these jobs.
A test asserts the absence of that `raise`, because it looks exactly like an
oversight and somebody will eventually "fix" it.

**Two things measured while doing it:**

`now()` is useless for timing inside a function — it is the transaction's start
time and never advances, so the first run of both wrappers recorded `0ms` and
an identical `started_at`. A duration that is always zero is worse than none:
it reads as "this work was instant" rather than "this was not measured". Both
use `clock_timestamp()`, and the snapshot then measured 169ms.

Zero statements captured is a FAILURE for the snapshot, unlike the prunes where
all-zeros is a normal night. `captured_at` defaults to `now()` so a conflict
can never cause a zero, and a healthy run takes about fifty rows (196 across
four runs in an hour). Zero means pg_stat_statements gave nothing — reset,
dropped or unreadable — which presents as a perfectly clean run of a snapshot
recording nothing.

### A test holds the declaration to the wiring

`writesLedger: true` is a claim, and an unchecked claim is the worst of the
three states: `false` is honest ignorance, `true` with wiring is the goal, and
`true` with nothing behind it reports `never-run` for ever — which reads as
"the deploy has not landed" and gets waited out. So a test parses the registry
and requires a `recordedCronRun` call naming every job that claims to report,
and the absence of one for every job that claims not to.

### Deployed and proven, 2026-12-06

The server went out at 20:08 UTC and the ledger worked on the first tick after
the function's cold boot at 20:09:41. The proof that mattered came at 21:07:

```
exchange-upkeep   error   631ms
  Overpass refused 521: it answered with no usable body.
  It said: error code: 521
```

pg_cron recorded that same tick as a success, as it had roughly 1,400 times
since October. That tick returned NORMALLY with `{ ok: false }` — so without
the verdict argument it would have been stored as `ok` and the watcher would
have been a green light wired to nothing, which is the fault it replaced.

`store-watchdog` reported `ok` with "store clock alive" in the same minute,
confirming the other call: a watchdog is judged on whether it performed its
check, not on what it found.

**One flaw only a real deploy could have shown.** Seven of the nine had not
reported, because their schedules had not come round — `storage-backup-nightly`
at 07:23, `compliance-expiry-reminders` at noon. They read as `never-run` and
the feed advised checking a deploy that had plainly worked. Hence
`not-yet-due`: a job cannot be late before its own patience window has elapsed
since the ledger started. Bounded by `staleAfterHours`, so after forty hours a
nightly job has no excuse; and an EMPTY ledger gets no grace at all, because
then nothing has shown that reporting works and "not deployed" is the right
answer.
