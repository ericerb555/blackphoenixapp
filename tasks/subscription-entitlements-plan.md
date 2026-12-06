# Subscriptions, features, and the bid room gate

Eric: the bid room gate has to attach to every subscription — and should we make
everything build-your-own, or keep stock plans with add-ons?

## You already have the hybrid. Three pieces, already built.

| Piece | Where | What it does |
|---|---|---|
| Stock plans | `subscriptionPlans.ts` | priced tiers per category, each with a feature list |
| Add-ons | `PORTAL_OPTIONS_BY_CATEGORY` | per-category extras — extra hours, reserve study, after-hours dispatch |
| Build-your-own | `PlanBuilderTab` | "Build Your Own Plan with AI", already in the portals |
| **The allow-map** | `tier-features.tsx` | owner-controlled `{category: {tier: {feature: bool}}}` — you can switch any feature on in any tier |
| **A ledger** | `entitlements.tsx` | event-sourced, idempotent, tracks hours, credits **and named features** |

The last two matter most and are easy to miss. `tier-features` already lets you
decide, per category and tier, which features are unlocked — without editing
code. And the entitlement ledger already counts named features per plan, not
just hours.

## The recommendation: keep stock plans. Sell tiers, gate on features.

Not because build-your-own is badly built — it works — but because of how people
buy.

**Against pure build-your-own as the front door:** a buyer facing a blank plan
builder has to know your product before they can price it, which is the one
thing a new subscriber does not have. It also costs you a headline price to
advertise, makes two customers impossible to compare, makes revenue impossible
to forecast, and gives support a different product per account.

**Stock tiers with add-ons** is the model almost every successful subscription
business converged on, and it is the one you already have. Three prices someone
can compare in ten seconds, then extras for the ones who want more. Keep the
plan builder for the customer who asks for something unusual — it is a good
closing tool, a poor shop window.

## The architectural point, which is the real answer to "attach to every subscription"

**Do not attach the bid room to plans. Attach it to a feature, and let plans
grant features.**

Define two:

    bid_room.post     may put work out to bid
    bid_room.quote    may bid on work

Then every route asks one question — *does this org hold `bid_room.quote`?* —
and never asks which plan they are on. Stock tier, add-on, or a bespoke plan
built for one customer: all three answer the same question, and your pricing can
change forever without anyone touching the gate.

This is also why the answer to his question is "both": once the check is on a
feature, the plan shape stops being an architectural decision and becomes purely
a commercial one, which is where it belongs.

## The gap that is the actual work

Neither existing piece can answer the question yet:

- `tier-features` is keyed by **(category, tier)** — not by who is asking.
- The entitlement ledger is keyed by **planId** — not by organisation.
- `organizations` in Postgres has **no link to a subscription at all**.

So the missing join is: **organisation → subscription → tier → features.** That
is the work, and it is not large, but it is the whole job.

And it lands on the same seam noted in the bid room plan: the gate wants to run
inside a Postgres RLS policy, while subscriptions live in the key-value store.
Two honest options:

- **Mirror the answer into Postgres** — a small `org_entitlements` table holding
  the resolved features per org, refreshed when a subscription changes. RLS can
  then enforce the gate itself, which is what makes it real rather than
  advisory. Extra moving part, but the check is where it needs to be.
- **Check in the edge function only** — simpler, no mirroring, but the gate is
  then advisory: anything talking to Postgres directly is not covered.

For a revenue gate I would mirror. An unsubscribed account being able to quote
is not a bug, it is somebody using the product without paying.

## Order of work

1. **Two feature names**, and add them to the allow-map so tiers can grant them.
2. **The join** — organisation to subscription, resolving to a feature set.
3. **`org_entitlements`** mirrored into Postgres, refreshed on subscription
   change.
4. **The gate**, in RLS: posting requires `bid_room.post`, bidding requires
   `bid_room.quote`.
5. Only then the rest of the marketplace — first refusal, contracted vendors,
   radius.

Nothing here is research. Step 2 is the one with real thinking in it, because it
decides what happens to an organisation whose subscription lapses mid-bid.

---

# Part 2 — "they only have access to that portal, and the add-ons if they pay"

Eric, 2026-12-05: *"can we make that when someone signs up for a portal they
only have access to that portal and the add on options if they pay for it. they
are included with the free trail periods but after that they will need access. i
dont want people having access to things they are not suppose to."*

## Most of this is built. Checked, not assumed.

| The rule | Where it lives | State |
|---|---|---|
| One portal per grant, enforced on the route | `PORTAL_ROUTE_GRANT` + `PortalAccessGuard` (App.tsx), `effectivePortalGrants` | **works** — a vendor typing `/landlord-portal` is refused |
| Trial / subscription / expired, resolved in one place | `resolveEntitlement` (planTier.ts) | **works**, and tested |
| "Every add-on is in the free trial; afterwards only what you bought" | `holdsAddOn` / `paysForAddOn`, `TRIAL_EXCLUDED_ADD_ON_IDS` | **works** — this is already written as Eric's rule, with on-call excluded on his decision |
| A generic, fail-closed add-on gate | `checkAddOn` (addOnAccess.tsx) | **works** |
| 15 days past due, then freeze | `accountStanding.ts` | **works** |

So the entitlement engine is not the gap. Three specific holes are.

## Hole 1 — everything that is not a `*-portal` route is open to anyone signed in

`App.tsx:955` defines `portalAllowedRoutes` — a per-portal-type allow-list, ten
entries, ~40 lines. `:1045` defines `hasCRMAccess`. `:1051` defines
`getGrantedAccess`. **None of the three is ever called.** At `:1149`:

```
// DISABLED: CRM and route restrictions for portals - portals handle their own access
// This prevents the blinking/redirect loop when switching roles
```

`PortalAccessGuard` covers exactly the ten `*-portal` pages. Everything else —
`bid-room`, `content-center`, `property-ai-studio`, `exchange`, `lead-crm`,
`materials-center`, `job-tracking-hub` — renders for any signed-in account that
types it. This is the literal answer to *"i dont want people having access to
things they are not suppose to"*, and it is ninety lines of dead code that looks
like a security control.

It must not simply be switched on. The list is stale and incomplete — a customer
legitimately needs `payment-complete`, `notification-settings`, `my-account` and
the policy pages, none of which are in it — so flipping it on as-is locks real
customers out of pages they use today. That is presumably half of why it was
disabled; the redirect loop was the other half.

## Hole 2 — only two features ask the add-on gate

`checkAddOn` is imported by `on-call.tsx` and `property-reports.tsx`. Nothing
else. Every other paid extra is ungated server-side.

Currently theoretical: production has **6 published tiers and zero published
add-ons** (`plan_tier:content:{solo,studio,agency}`,
`plan_tier:vendor:{listed,preferred,stocked}`, all with empty `includedAddOns`).
Nothing but on-call and reports is purchasable as an add-on yet, so this hole
widens the moment one is published — the gate has to be the habit before the
catalogue fills.

## Hole 3 — a lapsed trial still opens the portal

`/intake/my-access` builds `grants` from `portal_access:` rows and `standing`
from `accountStanding`. **It never consults `resolveEntitlement`.** So when a
trial ends, `portal_access:` is still `active`, the portal still opens, and the
only thing that lapses is the two add-ons that ask.

What production holds, read 2026-12-05:

- 11 `feature_grant:` rows. Ten are trials — `level: full`, `trialMonths: 6`,
  no Stripe subscription — and one is a real paid vendor subscription on tier
  `stocked`.
- Every trial is still running. They end **2027-01-22** (vendor), 2027-01-28,
  2027-01-30 ×2, 2027-01-31 (landlord), 2027-02-03, 2027-05-05, 2027-05-29 ×2,
  2027-06-01.
- 24 `portal_access:` rows, 2 `subscription:` rows, 0 cohort rows.

So nothing is wrong for anybody today, and the first date that tests this is
**2027-01-22**. That is the deadline this plan is really against.

## The decision this needs from Eric, because it closes real customers' portals

When a six-month trial ends and they have not subscribed, does the **portal
itself** close, or does the portal stay open and only the **add-ons** lock?

His sentence reads both ways: *"the add on options if they pay for it ...
included with the free trail periods but after that they will need access"* —
"they" could be the add-ons alone, or access generally. Everything else in the
platform says a portal IS a subscription ([[cohorts-are-the-money-spine]],
three tiers plus add-ons), which argues the portal closes too. But that is ten
live accounts, and guessing it is not on.

Not asked, because the answer is already his: a lapsed account sees the same
screen a frozen one does, and the freeze *"never touches emergencies, owners,
admins or employees"* — so `employee` grants are never affected by any of this.

## The work, once that is answered

1. **`src/app/lib/portalAccess.ts`** — one list per portal type, plus an
   ALWAYS_ALLOWED set (policies, payment-complete, notification-settings,
   account, onboarding). Built the way `adminAccess.ts` was and tested the same
   way: every route checked against `pageMap`, so a renamed page fails a test
   instead of becoming a locked door.
2. **Delete the three dead functions in `App.tsx`** and gate on the new list —
   repair, not a second copy. Refuse to the account's own portal home, never to
   a route that is itself refused, which is the loop the old code died of.
3. **Entitlement into the route answer.** `/intake/my-access` returns the
   resolved entitlement alongside `grants`, so one round trip tells the guard
   whether this is a trial, a subscription, or neither, and when it ends.
4. **Add-on routes gate on the add-on**, server-side via `checkAddOn`, with the
   route list naming which add-on each page needs. The client gate is UX; the
   endpoint is the gate.
5. **A trial-ending notice** before the date, not on it — the add-ons a
   trialist is *borrowing* are exactly what `paysForAddOn` already distinguishes
   from what they own, which is the conversion screen this needs.

## Eric's answer, 2026-12-05

**The portal stays open; only the add-ons lock.** Signing up buys the portal;
the extras stop when the trial does unless they are paid for.

That retires Hole 3 entirely — `/intake/my-access` keeping the portal open after
a trial ends is now the CORRECT behaviour, not a gap, and nobody's portal closes
on 2027-01-22. `holdsAddOn` already drops a lapsed trialist to only what they
bought, which is the whole of the rule.

## Status

**Hole 1 — DONE.**

- `src/app/lib/portalAccess.ts` — `STAFF_ONLY_ROUTES`, composed from a named
  staff-page list **plus `OWNER_ONLY_ROUTES`**, with `PORTAL_ALLOWED_ROUTES`
  moved out of `App.tsx` (where it was dead) and now used by the test as proof
  the gate cannot shut a portal out of a page it needs.
- `App.tsx` — the hardcoded 23-entry `adminRoutes` array is gone, replaced by
  `isStaffOnlyRoute`. `hasCRMAccess`, `getGrantedAccess` and
  `portalAllowedRoutes` deleted — all three were never called. The refusal now
  aims at `portalHomeFor(accountType)` instead of the public landing page,
  which is what removes the redirect loop the old code was disabled over: a
  portal home is never itself staff-only, and the test asserts that.
- `tests/portalAccess.test.ts` — 13 tests, weighted toward the dangerous
  direction (shutting a customer out), with the near-misses named individually:
  `crm` is a landlord's own, `materials-center` a customer's,
  `time-tracking` an employee's own timesheet, `order-history` a shopper's own.

**What the test caught that review had not:** nineteen `OWNER_ONLY_ROUTES`
entries — `refunds`, `bank-accounts`, `stripe-connect`, `role-management`,
`financial-reconciliation`, `payment-center`, `discount-grants` among them —
were closed to our own ADMINISTRATORS while standing open to any signed-in
customer. Exactly backwards, and invisible while the two lists were copied
instead of composed. `STAFF_ONLY_ROUTES` now unions `OWNER_ONLY_ROUTES` by
construction so it cannot recur.

Verified: `npm run precommit` — 5370 tests / 0 failed, typecheck app 275 /
server 82 / harness 0 at baseline, smoke 393 rendered / 0 threw.

**Hole 2 — the foundation is DONE, and fixing it turned up a money bug.**

The plan here was a route→add-on map that blocks pages. **That would have been
wrong**, and `property-reports.tsx` already says why: the gate belongs on *the
document*, not on the offer. *"A landlord should always be able to see what the
reports are, what they cost and what their property still needs — hiding that
would lose the sale this add-on exists to make."* So a paid feature's PAGE stays
open and its endpoint refuses — which is also why no add-on route appears in
`STAFF_ONLY_ROUTES`, asserted by a test.

What the client needs instead is one truthful answer about its own entitlement,
and `/me/entitlements` was not giving one.

**It told the only paying subscriber on the platform that they had no plan.**
The route did its own trial arithmetic rather than calling `resolveEntitlement`.
A paid grant carries `tierId` and `stripeSubscriptionId` and NO trial dates, so
`new Date(grant.trialEnd)` was `NaN`, `nowMs < NaN` was false, and the account
fell through to `level: 'standard', needsPlan: true`. The live vendor on tier
`stocked` was being shown "choose a plan".

**Its paid-plan escape hatch could never fire.** `hasPlan` read
`subscription:<email>`, but that prefix is keyed by SUBSCRIPTION ID — what
`hour-transfers.tsx` and `condo-associations.tsx` write, as `planTier.ts`
already documented. Both production rows are `subscription:SUB-<uuid>`. A
constant false dressed as a check, which is why nothing caught the first bug.
It also ignored `grant.status`, so a cancelled grant with a future trial end
still read as live.

**And the client half would have punished paying.** `FeatureGate` — live on the
landlord portal's Market Rent Finder, Tenant Sub-Portals and Document Vault —
unlocked on `level === 'full'`. `full` is the TRIAL's level; a subscriber's is
their tier id. Converting from trial to paid would have blurred all three
behind "requires a plan" on the day they started paying.

Fixed: the route resolves through `resolveEntitlement` and returns `source`,
`addOnIds` (held now) and `paidAddOnIds` (survive the trial) — the two halves a
conversion screen needs. `FeatureGate` gates on `needsPlan`. 16 tests in
`tests/meEntitlements.test.ts`, built on the real production grant shapes.

**NEEDS A SERVER DEPLOY** — `npm run deploy:server`. Pushing `main` ships the
client half only, and the client half alone makes nothing worse.

**Still to do:** `checkAddOn` on each new paid feature's endpoints as the
catalogue fills. The habit and the one true answer are in place; there is
nothing else purchasable to gate yet.

**Original Hole 2 note, kept:** The add-on gate is still only on-call and
property-reports. Nothing else is purchasable as an add-on in production yet
(6 tiers, 0 add-ons), so the habit has to be in place before the catalogue
fills rather than after. The work: a route→add-on map beside
`STAFF_ONLY_ROUTES`, the client asking `/me/entitlement` once, and
`checkAddOn` on each feature's endpoints — the endpoint being the real gate,
as `on-call.tsx` and `property-reports.tsx` already do it.
