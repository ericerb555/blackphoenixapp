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

- [ ] A1. `payrollRuns.ts` — the record, the status ladder (reusing
      `payrollStage`), and the gross from approved entries. Pure, so it can be
      tested.
- [ ] A2. `GET /payroll-runs` and `POST /payroll-runs/:start`, admin-only.
- [ ] A3. The fortnight approval writes the run's `approved` status.
- [ ] A4. `HREmployeeHub` reads and writes runs through those routes;
      `saveDual('hr_payroll')` and `SEED_PAYROLL` go.
- [ ] A5. Tests: the ladder refuses to go backwards, a period has exactly one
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

- [ ] B1. `loadFromDatabase` asks `/kv/get?key=…`.
- [ ] B2. `reconcile(server, local)` in `database.ts`, used by `loadDual`.
- [ ] B3. Write the union back when it differs from what the server had.
- [ ] B4. Tests: a local-only row survives; a shared row takes the server's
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

_(to be filled in when the items are done)_
