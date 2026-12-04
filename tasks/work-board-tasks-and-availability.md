# The work board as the place to task anyone, and employees declaring when they work

Eric, 2026-12-03:

> "ok let get back to the work board this needs to be the place i can task
> anything to anyone. we also need to make sure that our eymployees have a
> place in the portal that the can let me know ahead of time the day and hours
> they are going to work if not full time"

## What is already built — checked first, per CLAUDE.md §13

| piece | state |
|---|---|
| `WorkBoard.tsx` (527 lines, 2026-12-01) | **Live.** Jobs × people for one day, leads with jobs nobody is on. Books through `POST /work-requests/:id/crew`. |
| `GET /schedule/board?date=` + `scheduleBoard.ts` | **Live.** One request answers the page; the join is server-side because "free" is one rule. |
| `availability.ts` → `availabilityOn()` | **Live and thorough.** Standing pattern + unavailability + existing bookings → `hoursFree`, with `assumedPattern` travelling alongside. |
| `unavailability.tsx` | **Live, and already self-serve** — an employee may file their own time off or call-out; only an admin may file for somebody else. Time off bites once approved; a call-out bites immediately. |
| Employee portal → **Tasks** tab | **Live, but it is work orders.** "My Work Orders — the jobs assigned to you." |
| Employee portal → **Schedule** tab | Live. |

## The two real gaps

### A. There is no task. There is only a job.

Nothing in the system is assignable except a `work_request` — a job raised for a
customer. There is no `task:` prefix anywhere on the server. So "pick up the
dumpster key", "call the inspector at 9", "photograph the Lowell site before
Friday" have nowhere to live, and the only way to give somebody one today is to
invent a customer job for it.

That is what "task anything to anyone" is asking for, and it does not exist.

### B. THE AVAILABILITY ENGINE'S INPUT IS NEVER WRITTEN.

This is the finding that matters, and it is the direct cause of Eric's second
sentence.

`availabilityOn` reads `tech.workingDays` and `tech.workingHours`. **Nothing in
the application ever sets either field.** Every match for those names in `src/`
belongs to a company record or a quote — not one writes an employee's pattern.

So this branch runs for every single person, every time:

```ts
const daysRecorded = Array.isArray(tech.workingDays) && tech.workingDays.length > 0;
const days = daysRecorded ? tech.workingDays! : DEFAULT_WORKING_DAYS;
```

Everybody is assumed to work a standard full week. For a full-timer that is
harmless. **For a part-timer it is wrong in the dangerous direction** — the
board shows them free on days they never said they could work, and Eric books
them. That is exactly "if not full time".

The engine was built correctly and its input was never collected. Same shape as
the SEO engine with zero rows, and `quoteDeletion.ts` that nothing called.

## The plan

### 1. Declared availability — do this first

Smallest change, biggest effect, and it needs no new concepts: fill in the
fields the engine already reads.

- **Employee portal → Schedule tab → "When I can work".**
  - A standing weekly pattern: which days, and start/end times.
  - Per-date exceptions ahead of time: "Thu 11th, 8–2 only".
- Writes `workingDays` / `workingHours` onto the employee's own roster record,
  plus `availability:<employeeId>:<date>` for a single day that differs.
- `availabilityOn` gains the per-date lookup, ahead of the standing pattern and
  behind unavailability — a call-out still wins over "I said I'd work".
- **Not an approval flow.** Time off is a request and already has one. This is
  a statement of fact about when somebody is able to work, and making Eric
  approve it would just delay the board being right.
- **The board must show which it is.** `assumedPattern` already exists and is
  already returned; surface it. "Free 8h (assuming a standard week)" and "Free
  4h (they told us)" are different facts and Eric should see which he has.

### 2. A task that is not a job

- `task:<id>` — title, detail, `assignedTo` (+ whether employee, subcontractor
  or vendor), optional `workRequestId`, date, estimated hours, status, priority,
  `createdBy`.
- Assignable from the **Work Board**, to anyone the board already lists.
- Appears in the employee portal **Tasks** tab beside their work orders — that
  tab already exists and already says "My Work Orders", so it gains a section
  rather than a new screen.
- **A dated task with hours consumes capacity**, through the same
  `availabilityOn` path as a booking. A board that shows somebody free while
  they are on a four-hour task is the lie this whole screen exists to prevent.
- **No second costing path.** Hours are clocked against a JOB, as they are
  today. A task carrying a `workRequestId` clocks to that job; a standalone
  task is done or not done. Inventing a second way to cost labour is how the
  quote ended up with three copies.

## Open questions for Eric

1. **Should a standalone task be clockable?** Recommended: no, for now — see
   above. If a task needs paying for, it should carry a job.
2. **Who can task whom?** Recommended: owner and admin can task anyone;
   employees cannot task each other in v1.
3. **Does declared availability need approving?** Recommended: no — see above.

## Order of work

1. Availability capture in the portal + `availabilityOn` reading it + the board
   showing told-us vs assumed. *(Fixes a live wrong answer.)*
2. The task record, its routes, and assigning from the board.
3. Tasks in the portal tab, and tasks consuming capacity.
