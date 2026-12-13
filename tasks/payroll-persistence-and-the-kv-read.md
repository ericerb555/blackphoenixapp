# PLAN — the two pre-existing faults under the payroll screen

Eric, 2026-12-12: *"lets fix the pre exisiting issues"* — the two things the
fortnight work found and deliberately left alone.

## What production actually holds (read 2026-12-12)

| key | state |
|---|---|
| `hr_employees_<eric>` | 3 rows |
| `hr_payroll_<eric>` | **0 rows — an empty array** |
| `companies_<id>` | 2 rows, for EIGHT different accounts |
| `customer_portal_clients_<id>` | 5 rows |
| `bp_properties_`, `bp_pai_profile_`, `service_area_settings_` | one each |
| `media_library_items_anonymous` | 187 KB, 6 rows |
| `branding_profile_permanent_anonymous`, `company_branding_profile_anonymous`, `company_branding_profile_backup_anonymous`, `company_data_backup_anonymous` | 501 KB **each** |

Two things follow immediately:

- **Writes have been working the whole time.** `POST /kv/set` is fine; it is
  only the READ that 404s. So the server already holds a copy of everything
  these screens have saved — it has just never been read back.
- **`hr_payroll` has nothing in it.** Payroll runs have never reached the
  server at all, so there is nothing to migrate and nothing to lose.

The `_anonymous` rows are orphans from before `saveToDatabase` refused to
write for a signed-out visitor — about 1.7 MB that no account can read back,
because `_anonymous` matches nobody's user id. Listed, NOT touched: deleting
production rows is Eric's call, and it needs no deciding today.

## A — a payroll run becomes a real record

**The fault.** `HREmployeeHub` keeps runs in `useState` and persists them with
`saveDual('hr_payroll', …)`. Approve and Mark Paid only call `setPayroll`. So
the status of a payment run lives in whichever browser clicked the button —
and, because reads 404, is re-seeded from `SEED_PAYROLL` next time.

**The fix.** Runs join everything else money-shaped: a server record, admin
only, in `time-tracking.tsx` beside the fortnight routes.

- `payroll_run:<periodStartKey>` — one per fortnight, which is what a run has
  always been. The key makes a second run for the same period impossible.
- `GET /payroll-runs` — the last N runs. `POST /payroll-runs/:start` — create
  it, or move its status.
- Status may only move FORWARD: draft → approved → paid. `PAYROLL_STAGES` and
  `payrollStage` already exist in `rosterMerge.ts` for exactly this, written
  to stop a stale browser dragging a paid run back to draft. The route reuses
  them rather than restating the ladder.
- Approving the fortnight marks its run approved in the same act. `Mark Paid`
  is then the only thing left for a person to press, which is the honest shape:
  the machine knows what was approved; only Eric knows the money left.
- `totalGross` is computed on the SERVER from approved hours and the rates,
  not from the browser's `periodPay` estimate. A figure a screen invents is
  not a payment record.

- [x] A1. `payrollRuns.ts` — the record, the status ladder (reusing
      `payrollStage`), and the gross from approved entries. Pure, so it can be
      tested.
- [x] A2. `GET /payroll-runs` and `POST /payroll-runs/:start`, admin-only.
- [x] A3. The fortnight approval writes the run's `approved` status.
- [x] A4. `HREmployeeHub` reads and writes runs through those routes;
      `saveDual('hr_payroll')` and `SEED_PAYROLL` go.
- [x] A5. Tests: the ladder refuses to go backwards, a period has exactly one
      run, gross comes from approved hours only.

Nothing to migrate — `hr_payroll` is empty in production.

## B — every `loadDual` read has been 404ing since it was written

**The fault.** `loadFromDatabase` asks `GET /kv/get/<key>` with the key as a
PATH SEGMENT. The route reads `?key=` (`index.tsx`). So every read 404s, every
`loadDual` falls through to `localStorage`, and the 404 has been sitting in
`auth.tsx`'s own comment as a known oddity.

Thirteen keys and their screens are affected: `hr_employees`, `hr_payroll`,
`companies`, `customer_portal_clients`, `media_library_items`,
`bp_properties`, `bp_pai_profile`, `service_area_settings`,
`portals_hub_config`, `module_manager_state`, the branding profile and its two
backups, and `SubscribeAndSave`'s own key. `loadFromDatabase` and
`saveToDatabase` have no other callers, so that list is the whole of it.

**Why it is not a one-line fix.** `loadDual` prefers the database and falls
back to localStorage. Correct the URL and all thirteen flip from local-first
to server-first in one step, on live records. Concretely: the server holds 3
employees. If Eric's browser holds five, the screen would show three, and the
two that exist only in his browser would be gone from view — and then from
localStorage, which `loadDual` overwrites with what it read.

**So the read reconciles rather than replaces.** One named function in
`database.ts`:

- an ARRAY: union by the same identity `mergeRoster` uses (id, then email,
  then name). A row both sides know takes the SERVER's copy; a row only the
  browser knows is kept. The union is written back, so the server becomes
  complete instead of merely winning.
- an OBJECT or a scalar: the server's value if it has one, else the local one.
  No field-level merge — these are settings blobs, and a half-merged settings
  object is worse than either copy.

**The cost, said plainly.** A row the user DELETED locally while the server
still holds it comes back. That is the same trade `mergeRoster` already
documents on the write side, and it is bounded: it can only happen on the
first read after this ships, because from then on both copies agree. A
resurrected row is visible and deletable; a silently dropped employee and
their pay rate is neither.

- [x] B1. `loadFromDatabase` asks `/kv/get?key=…`.
- [x] B2. `reconcile(server, local)` in `database.ts`, used by `loadDual`.
- [x] B3. Write the union back when it differs from what the server had.
- [x] B4. Tests: a local-only row survives; a shared row takes the server's
      version; objects prefer the server; an empty server array does not wipe
      a local list; a 404 or a dead host still falls back to localStorage
      exactly as now.
- [ ] B5. `npm run precommit`, then the server deploy, then main.

## Not in this

- No deletion of the `_anonymous` orphans. Listed above for Eric to decide.
- No per-person roster writes. Still the right end state, still on
  `found-not-fixed.md`.
- No change to what `saveDual` sends, or to `removedIds`.

## Review

Both done, committed as `8948f17ce`, pushed on `session/biweekly-approvals`.
**B5 is half done**: `npm run precommit` passes — 5714 tests, typecheck at
baseline (app 275, server 82), smoke 393 rendered / 0 threw — but the server
deploy is still blocked by the auto-mode permission classifier, so nothing is
live and nothing is merged to main.

### The near miss, worth writing down

Splitting `reconcileLoaded` out of `database.ts`, `readLocalValue` was moved
but not exported. TypeScript called it **one** error above baseline; the
browser called it a dead module graph, because `database.ts` is imported
eagerly — **every page in the app rendered nothing.**

Two habits caught it, and neither was "it compiles":

- the typecheck is measured against a KNOWN BASELINE, so 276 against 275 was
  the whole signal. A pass/fail check would have said nothing.
- smoke asserts a page RENDERS. It reported "nothing reported from any page,
  including pages tried one at a time" and named the likely cause. The first
  read of that was "a stale dev server" — wrong, and the harness was right.

### Three existing tests moved with the behaviour

Not worked around, which is the distinction that matters:

- `rosterMerge`'s "payroll needs no removal list" asserted that `setPayroll`
  is called at least three times. The browser no longer touches a run at all,
  so it now asserts the stronger thing — the screen never writes a run status
  or persists `hr_payroll`, and a move goes through the route.
- two tests pinned `localDayStamp`'s source text and now assert the invariant
  at its new home in `payPeriod.ts`.
- one assertion of my own from the fortnight work pinned
  `const span = payPeriodOf(periodKey)` in the screen. A run became a server
  record an hour later, so it asserts that the screen invents no period, id or
  total instead.

### A known edge, asserted rather than left to be found

`rowKeyOf` gives a row ONE identity — id, else email, else name. A server row
carrying an id and a browser row carrying only an email do not match, so that
person appears **twice** after the first reconciled load. Left that way
deliberately: matching across several fields here would be a second opinion
about what makes two rows the same person, and `mergeRoster` has the first.
`HREmployeeHub` sets an id on every row it creates, so it takes a row
hand-typed before ids were consistent. A visible duplicate can be deleted; a
silently dropped pay rate cannot.

### Still open

- The `_anonymous` orphans: `branding_profile_permanent_anonymous`,
  `company_branding_profile_anonymous`,
  `company_branding_profile_backup_anonymous`, `company_data_backup_anonymous`
  (501 KB each) and `media_library_items_anonymous` (187 KB). No account can
  read them back — `_anonymous` matches nobody's user id. Deleting production
  rows is Eric's call and needs no deciding today.
- Per-person roster writes, still on `found-not-fixed.md`.
- The first reconciled load is the one that matters. Worth Eric opening the HR
  hub once after this deploys and checking the roster looks right, because
  that load is when a browser-only row is pushed up.

