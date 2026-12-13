# PLAN — bi-weekly payroll approvals

Eric, 2026-12-12: *"add bi weekly approvales"* — after asking whether he or an
admin sees a timesheet before it is paid.

Today approval is **one shift at a time**. A fortnight of five people is
roughly seventy clicks, and there is nothing that says "this period is done".

## What already exists — this is a repair, not a new system

| piece | where | state |
|---|---|---|
| per-shift approval | `time-tracking.tsx` `POST /entries/:id/approve` | works, admin-only, freezes the entry |
| a range report | `time-tracking.tsx` `GET /payroll-report?startDate&endDate` | works, sums **approved** entries only |
| `hoursThisPeriod` | `time-tracking.tsx` `GET /hours-summary` | **rolling last 14 days** — overlapping, so hours can fall in two "periods" |
| a payroll run | `HREmployeeHub.tsx:1208` | dates **hardcoded** `2026-07-26 → 2026-08-08`; Approve / Mark Paid are local state and approve **no** time entry |
| bi-weekly already assumed | `HREmployeeHub.tsx:502` | salary is `payRate / 26` — 26 periods a year |
| local-day / Monday arithmetic | `src/app/lib/weekDays.ts` | the one correct copy; `payPeriodOf` belongs beside it |

So the cycle is already bi-weekly everywhere except in the two places that
decide what gets paid.

## Decisions taken

- **Anchor: Monday 2026-12-07.** Periods count 14 days from there, so they tile
  exactly and never overlap. Current period `2026-12-07 → 2026-12-20`.
- **A period approval takes everything payable** in it, whether or not the
  employee pressed *Send to payroll*. Same as per-shift Approve allows today;
  nobody goes unpaid for forgetting to submit.

## Item 0 — the kv guards admit `employee`, and that gates everything else

Checked because item 5 puts an **Approve period** button on a page an employee
account can already open (`time-tracking` is in `PORTAL_ALLOWED_ROUTES` for
`employee`, `portalAccess.ts:83`, and `routes.tsx:506` maps it to
`HREmployeeHub`). The page turned out to be the smaller problem.

`requireKvAccess` and `requireKvStaff` (`index.tsx:4897` and `:4905`) both
admit `STAFF_VIEW_ROLES` (`identity.ts:97`), and that set contains
**`employee`**. They guard three generic routes:

    GET  /kv/get?key=<exact key>        read any single record
    GET  /kv/get-by-prefix?prefix=<p>   bulk scan
    POST /kv/set                        write any single record

So an employee-role account can read **and write** any kv key by name, and
scan by prefix. No id needed for the scan:

    ?prefix=hr_employees_   every roster, every pay rate and bill rate
    ?prefix=quote:          the quote ledger
    ?prefix=pipeline_       work requests, contacts, quote totals

`POST /kv/set` takes the same guard, so the same account can write them.
`mergeRoster` stops a stale array DELETING a colleague; it explicitly lets a
real edit win, so it does not stop an edit — including an edit to a pay rate.

This is the distinction `trustedRole.ts:36` already documents and
`tests/customerDataAccess.test.ts:141` already asserts — `employee` must not be
in `ADMIN_ROLE_SET`, because a company-side role is not permission to read
about customers. The kv routes reach for the STAFF set instead, and no test
covers them.

Role itself is sound: `trustedRole` reads `app_metadata` only, so nobody can
name themselves staff from the browser. The hole is which set the guard uses.

### The fix

The role decision moves out of the route and into one pure, importable
function, because a guard inside `index.tsx` cannot be tested — that file is a
Deno server entry with side effects, which is why no test covers these four
routes today.

**New `supabase/functions/server/kvAccess.ts`**, beside `trustedRole.ts`:

    kvAccessAllowed({ admin, role, userId, email, key, scope })  // -> boolean

      admin             -> allow, both scopes
      scope 'scan'      -> admin only. A prefix scan returns whole books.
      scope 'key'       -> the caller's own key only: kvOwnKey(key, userId, email)

`kvOwnKey` and `KV_GUEST_PREFIXES` move here from `index.tsx:4884` and `:4863`
— **moved, not copied**; the originals go, so there stays one copy.

`requireKvAccess` and `requireKvStaff` become thin wrappers: resolve the actor,
call the predicate, return the same 401/403 JSON they return now. The
`STAFF_VIEW_ROLES` bypass is deleted from both. Four routes take the change:

    GET    /kv/get             requireKvAccess   scope 'key'
    POST   /kv/set             requireKvAccess   scope 'key'
    GET    /kv/get-by-prefix   requireKvStaff    scope 'scan'
    DELETE /kv/delete          requireKvStaff    scope 'scan'

### Blast radius, measured rather than assumed

Everything in `src/` that calls these routes:

| caller | key | after the fix |
|---|---|---|
| `database.ts:197` `/kv/get` | `<key>_<userId>` | unchanged — ownership branch. (It 404s anyway; see below.) |
| `database.ts:87` `/kv/set` | `<key>_<userId>` | unchanged — ownership branch |
| `AdminAlertsPanel.tsx:379` `/kv/set` | `pipeline_<wrId>` — **shared** | admin-only now, and the panel already renders only when `isAdmin` (`EmployeePortalView.tsx:849`). The call is fire-and-forget with `.catch(() => {})` and localStorage carries the item regardless, so even a refusal is silent and harmless. |

- **Nothing** in `src/` calls `/kv/get-by-prefix` or `/kv/delete`.
- **No other edge function** calls any of the four over HTTP (checked across
  `supabase/functions/`). Server-internal `kv.get` / `kv.set` do not pass
  through a route and are unaffected.
- `KV_GUEST_PREFIXES` is empty, so portal guests already had no prefix
  allowance. Unchanged.
- Both `isRosterKey` lists in play (`hr_employees`, `hr_payroll`) are written
  per-user, so `mergeRoster` keeps working through the ownership branch.

The residual risk is a non-admin staff account somewhere reading a SHARED key
through `/kv/get` that these greps missed. The failure mode is a JSON 403, and
`loadDual` already treats any non-OK as "working offline" and falls back to
localStorage — so an unknown caller degrades rather than breaks.

### Items

- [x] 0a. `kvAccess.ts` with `kvAccessAllowed`, `kvOwnKey` and
      `KV_GUEST_PREFIXES` moved into it; `requireKvAccess` / `requireKvStaff`
      reduced to wrappers over it, staff bypass deleted; the four routes pass
      their scope.
- [x] 0b. `tests/kvAccess.test.ts` — an `employee` is refused a key that is not
      its own, refused a scan, and ALLOWED its own `<key>_<userId>`; a key
      ending in somebody else's id is refused; `owner` and `admin` are allowed
      both scopes. Plus one assertion in `tests/customerDataAccess.test.ts`
      tying the predicate to `ADMIN_ROLE_SET`, so the two sets cannot drift
      apart again — which is exactly how this happened.
- [x] 0c. `HREmployeeHub` refuses a non-admin on the client, using the
      `const { isAdmin } = useAuth()` pattern `EmployeePortalView.tsx:137`
      already uses. UX only; the server stays the boundary.
- [x] 0f. **The smoke harness cannot see this page any more.** `fixtureBody()`
      (`scripts/smokeFixtures.ts:106`) has no `signedIn` key, so
      `askServerForAuthority` returns before granting anything and `isAdmin`
      is false for the whole sweep. With 0c in place, all four HR-hub names
      (`payroll`, `hr-employee-hub`, `time-tracking`, `enterprise-hr`) render
      the refusal instead of the page — the run still passes and proves
      nothing, right before item 5 adds UI there. The fix is three keys on
      `fixtureBody`: `signedIn: true`, `isAdmin: true`, `role: 'admin'`.
      NEEDS ERIC: it is harness-only, but it widens what all 393 targets
      render — every admin-only branch in the app starts being smoked for the
      first time, which may surface real crashes and move the baseline.

- [ ] 0d. `npm run precommit` against the known baselines, then
      `npm run deploy:server` — this is server-only and does not ship with the
      site. It lands on the next cold boot, so wait for `booted` before
      judging it.
- [ ] 0e. Prove it with a request, not by reading the diff: as an admin,
      `/kv/get?key=hr_employees_<owner id>` still returns 200; as a non-admin,
      the same key and a `?prefix=hr_employees_` scan both return 403. **The
      second half needs an employee-role token — Eric's call how to supply
      one.**

### Separately, and NOT in this change

`loadFromDatabase` requests `/kv/get/<key>` as a path segment
(`database.ts:197`); the route reads `?key=` (`index.tsx:4977`). Every read
404s, which is the 404 already written down at `auth.tsx:150`. So `loadDual`
has been **localStorage-only** — the HR roster, pay rates and payroll runs live
in whichever browser typed them, and `saveDual` writes to a server copy nobody
reads back. Correcting the URL would suddenly start serving server data into
screens that have only ever shown local data, on live employee records. That
needs Eric's say-so on its own, not a side effect of this one.

## Todo

- [x] 1. `payPeriodOf(date)` in `src/app/lib/weekDays.ts` — anchored 14-day
      period `{ start, end }` from the 2026-12-07 anchor, local days, with the
      same anchor constant mirrored server-side in `time-tracking.tsx`. Unit
      test the tiling: no gap, no overlap, correct across the March DST change.
- [x] 2. Extract the body of `POST /entries/:id/approve` into one named
      `approveOneEntry(entry)` and have the route call it. The route's body is
      **removed**, not copied — one approval rule, one place.
- [x] 3. `GET /pay-periods/:start` — admin-only. The period's shifts grouped by
      employee: hours, what is already approved, what is held
      (`blockedFromPayroll`) and what has unassigned hours. This is the screen
      Eric reads **before** approving.
- [x] 4. `POST /pay-periods/:start/approve` — admin-only. Approves every
      payable entry in the period through `approveOneEntry`. **Refuses the
      whole period** if any shift is held or has unassigned hours, naming the
      person and the date — the same `reviewReason` text already used. Returns
      counts approved / skipped-already-approved.
- [x] 5. `HREmployeeHub` — the run's dates come from `payPeriodOf` instead of
      the hardcoded pair; a `← period →` selector; one **Approve period**
      button calling item 4, showing the refusal list when it refuses. The
      existing per-shift Approve **stays**.
- [x] 6. `npm run precommit`, then commit naming paths.

## Not in this change

- No automatic payment and no payment execution — approval is still only
  "payroll may take these hours".
- Nothing about how employees enter or submit time changes.
- No bulk-destructive anything; approval only ever sets `approved: true`, and
  only on Eric's click.
- Mark Paid stays local state. Making a run a real server record is its own
  change; say so rather than half-doing it here.

## A note on testing, because this is live

Item 4 writes to real time entries and an approved entry is frozen. The period
arithmetic (item 1) gets unit tests locally, and the period **view** (item 3)
is read-only and safe to look at against production. The first real period
approval should be Eric's own click on a period he has read, not a session's
smoke test.

## Review

Built, tested, committed and pushed on `session/biweekly-approvals`.
**NOT deployed and NOT merged** — see "What is left" below.

`5694` tests pass (up 28 from the 5666 baseline), typecheck at baseline
(app 275, server 82), smoke 393 rendered / 0 threw.

### What shipped, in two commits

`c7845e084` — the kv guards answer to admin rather than staff. The decision
is a pure function in `kvAccess.ts` because a guard inside `index.tsx` cannot
be tested, which is why four routes over the whole store had no coverage.
`kvOwnKey` and `KV_GUEST_PREFIXES` moved with it, originals deleted.

The second commit — the fortnight. `payPeriod.ts` anchors periods to Monday
2026-12-07; `approveOneEntry` is the one definition of approval and both
routes call it; `GET /pay-periods/:start` and
`POST /pay-periods/:start/approve` are admin-only and built from one gather;
the payroll tab leads with the period, its totals, its blockers and one
Approve button.

### Three things found on the way that were not in the plan

1. **The smoke sweep ran as a signed-in nobody.** `fixtureBody()` had no
   `signedIn` key, so `askServerForAuthority` returned before granting
   anything: every control behind `isAdmin` or `isOwner` had never been
   rendered by the harness. Fixed (0f) and all 393 still pass, now with those
   branches rendering.
2. **Approving twice moved `approvedAt`.** The old route re-stamped it. On a
   fortnight that would have rewritten the approval time on every shift in it,
   and `approvedAt` is the one field saying when somebody agreed to pay. An
   already-approved shift is now a no-op.
3. **Two tests pinned `localDayStamp`'s source text**, so moving it failed the
   suite although behaviour was identical. Both now assert the invariant at
   its new home — the same lesson as the last time this happened.

### What is left, and why

- **0d — the server deploy did not run.** The auto-mode permission classifier
  blocked `npm run deploy:server`. Nothing is wrong with the tree: it is
  clean, committed and pushed. It needs Eric to run it or to allow it.
- **The merge to main is deliberately held until after that deploy.** Vercel
  builds `main`, so merging first would put the fortnight panel in front of
  customers' admins while `/pay-periods/...` still 404s.
- **0e — the 403 is unproven by a request.** The code path and the unit tests
  say an `employee` role is refused, but no request has proved it, and a
  control is not verified until one does. It needs a non-admin login; a
  session should not create an account in production to get one.

### Still not done, and still worth doing

`Mark Paid` remains browser state — `hr_payroll` is saved per-user through
`saveDual`, so a payroll run's status lives in whichever browser clicked it.
And `loadFromDatabase` asks `/kv/get/<key>` as a path segment while the route
reads `?key=`, so every read 404s and `loadDual` has always been
localStorage-only. Correcting that URL would start serving server data into
screens that have only ever shown local data, on live employee records — it
needs its own decision, not a side effect of this work.

