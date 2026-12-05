# PLAN — full code cleanup, scanned 2026-12-05

Eric: *"lets run a scan and plan a full clean up of the code"*.

**This is not a new audit.** `docs/audit-2026-12-03-dead-and-duplicated.md` ran
two days ago and its first two items are already shipped in `fccbd7039`. This
re-runs that audit's documented method, records what moved, and adds the
dimensions it did not cover — files, dependencies, logging and file size.

Numbering continues from that commit: it did Cleanup 1 and 2, so this starts at
**Cleanup 3**.

Nothing below has been deleted. Every item carries the evidence that produced
it, because deleting on a heuristic is how a working feature disappears.

## What moved since 2026-12-03

| Audit item | State | Where |
|---|---|---|
| A1 — "Schedule New Job" saved nothing | **done** | `fccbd7039` |
| B1 — two hour ledgers | **done** | `fccbd7039` |
| C3 — receipts not editable | **done** | `1a0da1fd6` |
| C2 — signed change order cannot move a locked price | planned | `47e9b8f2b`, `637b8e097` |
| A2 — two stub tabs | **still open** | `JobTrackingHub.tsx:685,699` |
| C1 — quote-learning loop open | **still open** | `server/index.tsx:15206` |
| D — 181 server routes with no caller | **still open** | needs triage |
| B2 — classic layout is a rule, not a task | **re-proved today**, see below |

Two re-verified by hand today, so they are not taken on trust:

- **A2**: `master-schedule` and `service-schedule` are still tab ids at
  `JobTrackingHub.tsx:234-235` and still render at `:685` and `:699`.
- **C1**: `proposeRate` is still called in exactly one place,
  `server/index.tsx:15206`, still as
  `proposeRate(v, Number(c.req.query('rate_' + v.key)) || 0)`. It returns null
  when that is 0, so a caller that does not already know every rate gets
  nothing. The loop is still open.

**B2 cost something again on 2026-12-05.** A commit was recovered from an
abandoned worktree that fixed the classic layout's ten-tab row — real bug, real
fix, cherry-picked as `05c51dc2e`. It is behind `?classic=1`, so Eric's phone
never renders it. The *same bug class* in the file his phone does render is
Cleanup 9 below, still open. One bug, two copies, and the invisible copy got
fixed first. The rule stands: new work goes in the command centre.

## Cleanup 3 — 11 files nothing references — **DONE `3b811921b`**

Shipped as 14 files, not 11: the identical `ImageWithFallback` copy from
Cleanup 5, `App-3.tsx` (Eric confirmed Figma Make is out) and
`login-page-1.tsx` went with them, and the app baseline dropped 332 → 331 for
that last one. Verified by `vite build` (34.45s) and the typecheck, which came
back app 275, server 82, harness 0 — the single drop being exactly the deleted
file's finding.


Verified unreferenced by grep across the repo (excluding `docs/audit*`, which
mention them as findings) and across all worktrees.

```
ATTRIBUTIONS-1.md              README-1.md
index-1.html                   package-1.json
postcss.config-1.mjs           vercel-1.json
vite.config-1.ts               upload-logo-1.ts
_server_index_modular.bak.txt
src/app/pages/RevenueMonetizationHub.tsx.backup
supabase/functions/make-server-57095a78/index.tsx.bak
```

The `-1` files are OneDrive sync-conflict copies — this repo lives inside
OneDrive, which is also what produced the 30 GB of synced `node_modules`
cleared today. `_server_index_modular.bak.txt` is an abandoned modularisation
sketch dated 9 August; it matters only as evidence for Cleanup 8.

*Safe. No imports, no build references, no deploy path. Minutes.*

### Two that are NOT in that list, deliberately

- **`src/imports/pasted_text/login-page-1.tsx`** — dead, but it contributes 1
  finding to `.typecheck-baseline.json`. Deleting it means dropping the app
  baseline 332 → 331 in the same commit, or the next run reads as an
  improvement nobody made.
- **`src/app/App-3.tsx`** — three lines, re-exporting `App`, commented
  *"for `__figma__entrypoint__.ts` compatibility"* and *"loaded dynamically by
  Make"*. There is no `__figma__entrypoint__.ts` in the repo, so nothing here
  consumes it — but the comment claims an **external** consumer (Figma Make).
  **Needs Eric's answer: is this project still opened in Figma Make?** If no,
  delete. If yes, it stays and the comment should say so louder. Three lines
  either way — do not guess.

## Cleanup 4 — 46 unused dependencies of 72

A whole second UI library is installed and never imported:

```
@mui/material  @mui/icons-material  @emotion/react  @emotion/styled
```

And 25 of 28 `@radix-ui/*` packages. Only **three** are actually imported —
`react-checkbox`, `react-label`, `react-select`, in
`src/app/components/ui/{checkbox,label,select}.tsx`. The other 25 are declared
and unreferenced.

Also unreferenced: `date-fns`, `react-hook-form`, `class-variance-authority`,
`cmdk`, `vaul`, `uuid`, `input-otp`, `next-themes`, `embla-carousel-react`,
`react-day-picker`, `react-dnd`, `react-dnd-html5-backend`, `react-popper`,
`@popperjs/core`, `react-resizable-panels`, `react-responsive-masonry`,
`react-slick`, `tw-animate-css`, `postprocessing`.

**Two false positives already removed from that list**, and the reason matters
for whoever re-runs this:

- `hono` — unreferenced in `src/`, because the Deno server imports it as
  `npm:hono`. It is load-bearing.
- `@types/qrcode` — a types package for `qrcode`, which *is* used.

*Method: remove in one batch, then `pnpm install && npm run build` and the
typecheck. Do not trust the grep alone — a package can be reached through a
transitive re-export or a Vite plugin. The build is the proof. Half a day,
mostly waiting.*

## Cleanup 5 — two features that exist twice, both live

Five duplicate component basenames. Three are fine, two are not.

**Real duplicates — two divergent implementations, both reachable:**

| Feature | Copy A | Copy B |
|---|---|---|
| SocialMediaHub | `components/` 703 lines, imported by `EnterpriseContentCenter` | `pages/` 1,439 lines, routed `social-media-hub` |
| ReferralRewards | `components/` 423 lines, imported by 3+ portals | `pages/` 282 lines, routed `referral-rewards` |

Same name, same job, different code, both on screen somewhere. This is the
audit's category B, and it is the one that needs a decision rather than a
deletion: **which copy is the real one?** Diff them first; the longer file is
not automatically the better one.

### Diffed 2026-12-05 — the recommendation

Eric asked for a recommendation rather than deciding blind. **Neither `pages/`
copy is orphaned** — both routes are genuinely linked from
`MarketingCommandCenter.tsx` (`:100` and `:57`), and `referral-rewards` is also
reached from `RevenueMonetizationHub.tsx:1421` — so neither can simply be
deleted.

**ReferralRewards → keep `components/` (423 lines).** It is what every portal
renders: 7 portal views plus `RewardsPerksHub`, 8 consumers against the
`pages/` copy's one route. It also calls more of the API —
`referrals/mine` and `referrals/my-code`, where `pages/` calls only
`referrals`. *Replace the 282-line `pages/` implementation with a ~5-line
re-export, which is the pattern `pages/SocialMediaManager.tsx` already uses.
The route keeps working and the duplicate implementation goes.*

**SocialMediaHub → keep `pages/` (1,439 lines).** It is a functional superset,
not merely longer: the same endpoints plus `/social/custom-accounts`, a
guided setup wizard, and dynamic platform connect in place of the `components/`
copy's three hardcoded `connect/<platform>` calls. `components/` types platform
as `'facebook' | 'instagram' | 'tiktok'`; `pages/` supports those three plus any
custom platform.

*The catch: `components/` is embedded as a panel inside
`EnterpriseContentCenter`, while `pages/` is a full page with a wizard, so one
cannot be dropped into the other. This is the "extract, don't copy" case from
CLAUDE.md §13 — pull the shared panel out of `pages/` and point both the route
and `EnterpriseContentCenter` at it. That is why it is not a deletion and
should follow the zero-risk items.*

**One dead copy — byte-identical, safe:**
`src/app/components/ImageWithFallback.tsx` is identical (`diff` is empty) to
`src/app/components/figma/ImageWithFallback.tsx`, and nothing imports the
non-`figma` one. Delete it with Cleanup 3.

**Two that are correct as they are** — thin route wrappers re-exporting a
component, which is a deliberate pattern here, not duplication:
`pages/SocialMediaManager.tsx` (5 lines) and
`src/imports/DirectoryLandingPage.tsx` (10 lines).

## Cleanup 6 — 1,602 `console.log` calls, 19 of them near customer data

**The 19 are DONE (`3b811921b`); the ~1,580 remain.** Thirteen printed real
data and now print the diagnosis without the person — a boolean for whether an
email exists, a payment id without the customer's address, a status without the
body. The worst, `PortalOnboarding.tsx`, logged the whole response body of the
set-password exchange on success as well as failure.

Two are deliberately still printing objects, because they want a
delete-or-wire decision rather than a redaction: `DataInitializer.tsx:86`
(Cleanup 10) and `WorkOrderCompletionReports.tsx:401` (Cleanup 11).


```
src/                             767
supabase/functions/server/       835
```

Of the 767 in `src/`, **19 mention `email`, `token`, `customer`, `payment`,
`card` or `secret`**. Browser console output is readable by anyone with the
device, and the server's lands in Supabase function logs.

*The 19 are a security review, not a cleanup — read each and decide. The
remaining ~1,580 are noise and should go behind a debug flag rather than be
deleted one by one. Start with the 19.*

## Cleanup 7 — triage the 181 uncalled server routes

Carried unchanged from the 2026-12-03 audit, which was explicit that 181 is
**a worklist, not a verdict**: the detector cannot see a route whose URL is
built from variables, or one called by another server module. A spot check
already found `/entries/:id/allocations` in the list and in active use.

*Classify into: called dynamically / called server-side / genuinely orphaned.
Produce a deletion list defensible line by line. The audit estimated an
afternoon and that still looks right. **Deleting a live route breaks
customers, so this one ships behind a tested deploy, not a push.***

## Cleanup 8 — `server/index.tsx` is 24,995 lines

The single largest structural problem in the repo, and the reason several
findings above were hard to see.

What makes it tractable: **the modular pattern already exists and works.**
There are 375 files in `supabase/functions/server/`, and real routers already
live in their own modules — `rental-portals.tsx` (4,202), `trash-estimator.tsx`
(2,749), `plans.tsx`, `time-tracking.tsx`, `quotes.tsx`. The August sketch in
`_server_index_modular.bak.txt` lists ~30 routers already imported this way.

So this is not a rewrite. It is moving route groups out of `index.tsx` into the
structure beside it, one group per commit, with the typecheck baseline as the
guard.

*Biggest item on the list and the least urgent. Do it in slices, after
Cleanup 7 has said which routes are even real. Do not start it in the same
week as a deploy.*

Runners-up worth slicing eventually: `QuoteToContractEditor.tsx` (8,484),
`EnterpriseContentCenter.tsx` (4,086), `ClientWorkRequestForm.tsx` (3,016).

## Cleanup 9 — the mobile bottom nav — **DONE `3401c1b85`**

Measured, fixed and verified. **The diagnosis below was partly wrong and is
kept for the correction, not the numbers** — read this block first.

**What was actually broken:** ten buttons at exactly 44px need 440px; the rail
had 374px; there was no `overflow-x-auto` and the root clips. So the last tab's
right edge landed at **448px on a 390px screen** — "Systems" entirely off
screen with no way to reach it, "Dropshippers" partly cut, nine of ten labels
squeezed into a 16px box. A whole navigation category unreachable on a phone.

**What was NOT broken: the tap targets.** The claim below that buttons collapse
to ~37px and fail 44px is **false**. This file's scoped block sets
`min-width: 44px` on every button and that rule does win. The first harness
reproduced the scoped block *by hand* and silently dropped that rule, so it
measured a stylesheet that does not exist. It now extracts the block from the
source file. **Lesson for the next measurement: read the style block, never
retype it.**

**After, at 390px:** every button ≥64px (64.9–106.2, they grow to fit the
label), labels clipped 0/10, rail scrollable over 532px, and scrolled to the
end the last tab is fully visible at 382.4px. Document `scrollWidth` stays
390px, so no page-level sideways scroll was introduced.

Eric chose the scrolling rail over five-plus-a-More-sheet, so no category moved
a tap deeper. The 64px had to go in the scoped block keyed on a data attribute,
because `globals.css:551`'s unlayered `min-width: 0` defeats the markup's
layered `min-w-[64px]`, and the block's own `min-width: 44px` then outranks
that — see the comment in the file for the specificity chain.

<details>
<summary>The original diagnosis, kept for the record (its tap-target claim is wrong)</summary>

Not from the old audit. Found while chasing Eric's *"the owner control center
is still a mess on the mobile devices"*.

`src/app/pages/UnifiedDashboardMobile.tsx:565` renders **all ten** tab
categories in a fixed bottom bar with no `overflow-x-auto`:

- container `px-2` leaves **374px** of a 390px screen
- ten buttons ask `min-w-[64px]` = **640px**
- `globals.css:551` `.flex > * { min-width: 0 }` is unlayered and so beats the
  layered `min-w-[64px]` utility under 640px — the same cascade mechanism
  `globals.css:53-73` documents for the padding reset
- so each button collapses to **~37px**, keeps 24px of `px-3` and 4px of
  border, and leaves **~9px** for a label that holds a 20px icon
- labels are `text-[11px] line-clamp-1`, so "Dropshippers" clamps to about one
  character; and 37px fails the 44px tap target the same file sets at `:199`

**Status: diagnosed by static cascade analysis, not yet measured in a browser.**
A measurement harness is written (loads the real built CSS and the verbatim
markup at 390px) and has not been run. Measure before fixing.

Eric chose "investigate further first" on the fix shape. The two candidates
were: five tabs plus a More sheet (the iOS pattern, and the only one where
every target clears 44px), or make the bar scroll.

</details>

## Cleanup 10 — four POSTs on every app start, to routes that do not exist

Found while reading the 19 logs from Cleanup 6, not by the route scan — the
route scan looks for server routes with no client caller, and this is the
mirror image: a **client caller with no server route**.

`DataInitializer` is mounted at `App.tsx:2029` and fires four POSTs:

```
/make-server-3eae23a6/customers/initialize      NOT on server
/make-server-3eae23a6/vendors/initialize         NOT on server
/make-server-3eae23a6/white-label/initialize     NOT on server
/make-server-3eae23a6/seed-pipeline-data         NOT on server
```

All four verified absent from `supabase/functions/server/`. The only
`initialize` routes that exist are `/dropshipper/initialize`,
`/company/config/initialize` and `/cohorts/initialize` — none of these.

Every call fails, every failure is swallowed, and each `catch` logs
**"Server offline — customers will use localStorage only"**. That line is a
false diagnosis: the server is fine, the route was never there. It is exactly
the trap in [[empty-screen-means-check-the-api-host]] — a swallowed fetch
failure that blames the host.

**The security half is already fixed and must not be re-fixed.** The comment at
`DataInitializer.tsx:31-50` records 2026-11-14: these were sent with the anon
key, returned 401 every time, and `ipReputation` scored each as
`auth_refused` — enough that turning on `IP_REPUTATION_ENFORCE` would have
banned every new visitor using requests the app sent itself. A session gate
went in and stopped that. What remains is a signed-in user firing four 404s and
a log line that lies.

After those four calls the component's only remaining effect is
`localStorage.setItem('dataInitialized', 'true')`. It seeds nothing locally and
renders `null`.

*Either delete the component and its flag, or restore the four routes if that
seeding is still wanted. Deleting is the smaller change and matches what the
file already says about itself. Check first whether anything reads
`dataInitialized`.*

## Cleanup 11 — an Email button whose handler is a log line

`WorkOrderCompletionReports.tsx:401`:

```js
onEmail={() => {
  // Email logic - could integrate with email service
  console.log('Email report:', selectedReport);
}}
```

The user clicks Email on a completion report and nothing is emailed. This is
the audit's A-category — reachable, looks like it works, does nothing — and the
2026-12-03 sweep missed it because that sweep matched `toast.success`, and this
one logs instead. **Worth re-running the A-category scan for
`console.log`-only handlers, not just toast-only ones.**

*Wire it to the mail path or remove the button. Removing is honest; a report
that cannot be emailed should not offer to be. Note that all email shares one
from-address — see [[all-email-shares-one-from-address]] — so check
`email_log:` before believing any send that is wired up.*

## Suggested order

| # | Item | Risk | Effort |
|---|---|---|---|
| ~~1~~ | ~~Cleanup 3 — dead files~~ | — | **DONE `3b811921b`** |
| ~~3~~ | ~~Cleanup 6, the 19 sensitive logs~~ | — | **DONE `3b811921b`** |
| ~~2~~ | ~~Cleanup 9 — the mobile nav~~ | — | **DONE `3401c1b85`** |
| 1 | Cleanup 5 — which SocialMediaHub / ReferralRewards is real (recommendation above) | medium, both live | half a day |
| 2 | Cleanup 10 / 11 — DataInitializer's four dead POSTs, and the Email button that logs | low; both need a delete-or-wire call | an hour |
| 4 | Cleanup 5 — decide which SocialMediaHub and ReferralRewards is real | medium, both are live | half a day |
| 5 | Cleanup 4 — 46 unused deps, proven by a build | low, build-gated | half a day |
| 6 | Cleanup 7 — triage the 181 routes | **high if rushed** | an afternoon |
| 7 | Cleanup 8 — slice `index.tsx` | high, do it slowly | weeks, in slices |
| 8 | A2, C1 from the old audit | low | half a day each |

Cleanup 1 and 2 were A1 and B1 and are shipped.

### What needs Eric before it starts

- **App-3.tsx** — is this project still opened in Figma Make? (Cleanup 3)
- **SocialMediaHub / ReferralRewards** — which copy is the one you use?
  (Cleanup 5)
- **Cleanup 7 and 9 reach customers.** Both want the tested path, not a push.

## Method, so this can be re-run

Extends the method block in `docs/audit-2026-12-03-dead-and-duplicated.md`,
which still works. New this round:

- Conflict/backup files: `git ls-files | grep -E '\-[0-9]+\.(ts|tsx|js|mjs|json|html|md|css)$'`
  and `grep -iE '\.(bak|old|orig|copy|backup)'`. **Date-named task files like
  `tasks/security-audit-2026-11-17.md` match that pattern and are not
  duplicates** — check before deleting.
- Unused deps: for each key of `package.json` `dependencies`, grep `src/`,
  `scripts/`, `api/` for `'<name>'`, `from '<name>`, `<name>/`. **Then subtract
  anything the Deno server imports as `npm:<name>`, and any `@types/*` whose
  base package is used.** Prove the result with a build.
- Duplicate components: `git ls-files 'src/**/*.tsx' | xargs -n1 basename | sort | uniq -d`,
  then `diff` each pair and check which is imported. Expect thin route
  wrappers; they are not duplicates.
- Orphan modules: **do not use a naive `from '…/<basename>'` grep.**
  `routes.tsx` uses `lazy(() => import(...))` 205 times, so that method reports
  most of `components/` as orphaned and is worthless. The 2026-12-03 audit's
  page-level method is the one that works.
