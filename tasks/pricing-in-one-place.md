# One place to read and change every price

Eric, 2026-10-17: *"this is out of control i want all the pricing and editing
for prices in the cohort section… one place to read and change all the pricing
for plans and subscription that link to stripe."*

He is right, and the reason is worth stating precisely, because it is not that
the system was designed badly.

## WHY IT FEELS OUT OF CONTROL

The decision he is asking for was already made. `cohortPricing.ts` opens with
*"This is the reason cohorts was chosen as the money spine: a cohort prices by
SEAT COUNT, through bands and an optional scaling curve"* — which `plan_tier`
cannot do. It has `cohortFromTier()`, pricing bands, seat scaling, and
`POST /cohorts/migrate-tiers` to carry the old shape into the new one. 314
lines, tested.

What never happened is the second half. Read off production 2026-10-17:

    cohorts            0
    plan_tier          6     3 vendor (active, live prices), 3 content (superseded)
    plan_addon        24     18 content across 6 audiences, all inactive
    feature_grant      8     the accounts actually being served
    subscription       1

The money spine exists in code and has nothing in it. Meanwhile the real price
editor is not in the cohort section at all:

| Where it lives today | What it is | Lines |
|---|---|---|
| OwnersDashboard, "plans" tab | `PlanTierAdmin` — tiers, add-ons, Stripe prices | 1,422 |
| CohortManagement, Territory-Based | founder slots, capacity. **No prices.** | 1,452 |
| CohortManagement, Advanced Plans | cohorts, subscriptions | 1,707 |
| `SubscriptionPlans`, `SubscriptionAddOnsPanel` | customer-facing price display | — |
| `OnCallPricingAdmin`, `ScreeningSettings` | on-call rates, screening fee | — |

So the price editor is behind a dashboard tab, the cohort screens are a
different page, and nothing shows the whole catalogue at once. That is the
entire complaint, and it is a UI problem rather than a data problem.

## WHAT IT COST ALREADY

Two failures this week came from nobody being able to see the catalogue in one
view:

1. Three `plan_tier:content:*` records carried the note *"NOT SELLABLE until a
   Stripe price is created"* and sat `active: false` for three weeks. A task
   file then told the next reader to create prices for them — which their own
   `supersededNote` forbids, because they were replaced by add-ons on
   2026-09-29 and the note ends **"Do not reactivate."** See the X3b
   correction in `todo.md`.
2. Of the 18 content add-ons that replaced them, **3 have a Stripe test price
   and 15 have no price at all.** Someone rehearsed the vendor audience and
   stopped. Nothing anywhere has a live price, which is the real reason the
   content centre cannot be bought.

Neither is a bug. Both are invisible states that no screen reports.

## THE INVARIANT THAT WOULD HAVE CAUGHT BOTH

> A record may be `active: true` only when a Stripe price exists for the mode
> being sold.

One rule, checkable without a model, and it turns both failures above into a
red row on a screen instead of three weeks of silence. It is the most valuable
single line in this plan.

---

## Phase 0 — rehearse the migration off production · **GATE**

`todo.md` X3 already says it, and it is not optional: *"Exercised in a
non-production Supabase project before any of it touches live data. This moves
the system of record for money while eight real accounts are attached to it."*

0 cohorts today means `migrate-tiers` has never run, so its first run would
also be its test. That happens on a branch, not on the thing eight people are
paying against.

- [ ] 0a. Create a Supabase branch, or a scratch project, from current schema.
- [ ] 0b. Copy the `plan_tier:*`, `plan_addon:*`, `feature_grant*` and
      `subscription:*` keys across. Not a dump of everything — these four
      prefixes, so what is tested is the migration and not the copy.
- [ ] 0c. Run `POST /cohorts/migrate-tiers`.
- [ ] 0d. Assert, as a written list rather than a glance: 6 tiers and 24
      add-ons present as cohorts; bands intact; `stripePriceId` and
      `stripePriceIdTest` carried on every record that had one; the 3
      superseded content tiers NOT resurrected as sellable; the 8 feature
      grants still resolving to the same entitlements as before.
- [ ] 0e. Only then consider running it against production, and separately.

**Phase 1 does not depend on this.** It is read-only and reports what is there,
including "no cohorts exist yet", which is itself the finding.

---

## Phase 1 — one screen, read-only · **IN PROGRESS**

Ships on its own, cannot break anything, and immediately answers "one place to
read all the pricing".

- [x] 1a. `pricingReadiness.ts` — pure, tested. Given a tier, add-on or cohort
      record, answer **can this be bought, and if not, why not**, as a list of
      plain reasons. This is where the invariant above lives. No Deno imports,
      so `node --test` can run it.
- [x] 1b. `GET /pricing/overview` — staff only. One call returns the whole
      catalogue: every tier, add-on and cohort with price, interval, both
      Stripe ids, active state, superseded note, bands, member count, and the
      readiness verdict. One route rather than four round trips, because the
      point is a single view.
- [x] 1c. `PricingOverview.tsx` — a third tab in `CohortManagement`, beside
      Territory-Based and Advanced Plans. Reads, renders, refuses to write.
      Sellable and not-sellable are visually distinct, and every not-sellable
      row states its reason.
- [x] 1d. Tests for 1a covering both real failures above as fixtures: a
      superseded tier, and an add-on priced in cents with no Stripe price.

## Phase 2 — editing in that same place · **DONE 2026-10-17**

Mostly not what this section expected, and the differences are the useful part.

- [x] 2d. **`PlanTierAdmin` moved, not rewritten.** It now renders inside the
      Pricing tab under an "Edit plans" view beside the catalogue, and the old
      Owner dashboard "Plans" tab is a pointer to it rather than a second copy.
      Two places was the thing being complained about.
- [x] 2a/2b. **Already existed, and are what moved.** `PlanTierAdmin` already
      edits price, interval, bands, blurb, features, limits and active through
      `POST /plan-tiers/:audience` and `/plan-addons/:audience`, and already
      offers create-test-price, create-live-price and attach-existing. Building
      a second editor against the same routes was the plan; reading them first
      showed there was nothing to build.
- [x] 2c. **Not done, because it was already enforced — and refusing would
      have been wrong.** The write route already refuses retired audiences via
      `retiredAudiences.ts`, carries Stripe linkage across an edit, detaches a
      price whose amount changed, and warns when the result cannot be bought.
      It deliberately WARNS rather than refusing `active: true` without a
      price, and that is correct: activating and then pricing is a legitimate
      order of work, and the sale is gated on the read paths instead.

### What auditing 2c found instead

- [x] **The public catalogue filtered on `active`, not on buyable.**
      `GET /public/plan-tiers` returned every tier with `active !== false`,
      attaching `purchasable: false` where there was no Stripe price — and
      `SubscriptionPlans`, its only reader, has never looked at that field. A
      tier switched on before its price existed would have rendered as an
      ordinary buyable plan and failed at checkout. The comment on that route
      already claimed it returned only tiers on sale; now it does.

      No record was affected: all three live vendor tiers hold a live-mode
      price and the server runs a live key, verified by calling the route.
      Closed because twenty-four add-ons are priced with no Stripe price, and
      the only thing standing between that and the pricing page was that
      nobody had switched one on.

- [x] **`pricingReadiness.ts` was a duplicate, and has been reconciled.**
      Written in Phase 1 with its own active/price/id checks, beside the
      `isPurchasable()`, `notPurchasableReason()` and `priceIdFor()` in
      `planTier.ts` that the write, checkout and public paths all use. The two
      already disagreed: `isPurchasable` grandfathers `active: undefined` as
      sellable, the copy called it switched off. No stored record omits
      `active`, so nothing broke.

      It now delegates, keeping only what it adds — superseded records, which
      nothing else in the codebase reads, and banded cohort pricing, which
      `planTier.ts` has never known about. A test asserts the two agree on
      every shape in both modes, so they cannot drift again.

## Phase 3 — the assistant · **ALREADY BUILT. DO NOT BUILD IT. 2026-10-17**

Checked before starting, after Phase 2 found two duplicates. It exists, and it
was built to the design this section specifies, including a safeguard this
section did not think to ask for.

`POST /plan-draft` in `plan-catalog.tsx`. Administrator only, takes a free-text
brief, backed by `ANTHROPIC_API_KEY`. Its own comments:

- **"IT PROPOSES; IT DOES NOT PUBLISH … This route writes nothing. The reply
  lands in the editor as fields, and the catalogue changes only when somebody
  presses save."** — that is 3a, already done.
- **"AND IT NEVER RETURNS A PRICE ID. A Stripe price id is a fact only Stripe
  can issue. A model cannot know one, so anything that looks like one is wrong
  by construction."** — a guard 3a did not specify and should have.
- **"Metered in the shared `ai` bucket by the prefix middleware"** — that is 3c.
- `LIMIT_VOCABULARY` gives it the limit keys this codebase actually reads, so
  it cannot invent a plausible-sounding one nothing will ever honour. That is
  the same idea as whitelisting model output to retrieved ids.

It is also already reachable: `PlanTierAdmin.tsx:845` calls it, and Phase 2
moved that component into the Pricing tab — so the assistant arrived in the one
place as a side effect. `ANTHROPIC_API_KEY` is configured, so it answers rather
than returning its 503.

- [x] 3a — done, in `/plan-draft`.
- [x] 3b — done, but **without a model**, which is better. "What cannot be
      bought right now and why" and "which add-ons have no price" are matters
      of fact, and Phase 1 answers them deterministically in
      `/pricing/overview` and `/pricing/needs-attention`. Asking a model a
      question the database can answer exactly is how a wrong answer gets a
      confident voice.
- [x] 3c — done, same `ai` bucket.

### The one real gap, and why it is not worth closing with AI

`/plan-draft` drafts a ladder of TIERS. Nothing drafts add-ons, and the
catalogue's actual problem is twenty-four add-ons that cannot be sold.

But they do not need drafting. They already carry prices — 7900, 19900 and
49900 cents — decided and written on 2026-09-29. What they lack is a Stripe
price id, which no model can produce, because only Stripe can issue one. An
assistant pointed at this problem could only restate it.

### What is actually blocking the sale

Creating the Stripe prices. Verified ready 2026-10-17:

    STRIPE_SECRET_KEY        set, and a LIVE key (confirmed via /public/plan-tiers)
    STRIPE_SECRET_KEY_TEST   set — and the exact name the route expects
    STRIPE_SECRET_KEY_SERVICES  NOT set, so activeMode() falls back as designed

So `POST /plan-addons/:audience/:id/stripe-price?mode=test` will work today for
the fifteen add-ons that have no price at all. That is Eric's call, not a
side effect of a phase: it writes to his Stripe account, test mode or not.

---

## SCOPE, DECIDED

**In:** `plan_tier`, `plan_addon`, `cohort` — everything that is a plan or a
subscription billed through Stripe.

**Out, but linked from the screen so nothing is hidden:**
`OnCallPricingAdmin` (hourly on-call rates) and `ScreeningSettings` (screening
fee). Different objects with a different lifecycle; folding them in would make
one screen that is really three.

**Territory-Based stays a separate tab.** It governs founder slots and
capacity, not price — checked, it has no price fields at all. Pricing becomes a
third tab beside the two, not surgery inside either.

## WHAT I WOULD NOT DO

**Not a rewrite of the pricing maths.** `cohortPricing.ts` is tested and
correct. Cohorts becomes the object that OWNS the price; it does not become a
second implementation of how a price is added up. Carried forward from the
earlier cohort plan, which already said this.

**Not a big-bang cutover.** `feature_grant` keeps working throughout. If the
cohort side is wrong, the grants are still the grants and nobody's access or
billing breaks while it is corrected.

**Not a model with write access to prices.** See 3a.

## Phase 4 — one home for pricing AND package build-out · **PROPOSED 2026-12-01**

Eric, 2026-12-01: *"why did the portal plans move everything should be out of
the cohort tab????"* and *"we need to plan how we can clean this up and make a
place where the pricing and package build out can be in the same place"*.

### What Phase 2 actually did, and the half it left

Phase 2 collapsed two price editors into one and put the survivor in
`PricingOverview`. That was right. Where `PricingOverview` got mounted was not:
it renders inside `CohortManagement` (`src/app/pages/CohortManagement.tsx:95`)
as that page's *Pricing* tab — and `systemMode` defaults to `'pricing'`
(`:22`), so opening Cohort Management lands on the plan editor and the two
cohort views are what you click away to.

So the complaint this document opens with — *"the price editor is behind a
dashboard tab, the cohort screens are a different page"* — was half-answered by
moving the editor **into** the cohort page. A cohort is who gets which tier.
What a tier costs is not a cohort question.

### Every place that edits a price or builds a package, today

| Where | What | Mounted in |
|---|---|---|
| `PricingOverview` + `PlanTierAdmin` | tiers, add-ons, Stripe prices — the real editor | `CohortManagement`, *Pricing* tab, and it is the default view |
| Owners dashboard, *Plans* tab | a pointer to the above | `OwnersDashboard` |
| `subscription-hub` | overview, customer subs, vendor subs | its own route |
| `MaintenancePlanCreator` | building a maintenance package | `UnifiedDashboard` |
| `MaintenancePlanEditor` | editing one | inside `SubscriptionPlans` |
| `PlanBuilderTab` | the catalogue-driven builder | three portal views + `ApplicationPlanBuilderSection` |
| `maintenance-config` | the service catalogue, skill levels, frequency tiers and regions a package is priced FROM | its own admin editor |

Seven doorways, and the two halves of one job — *what things cost* and *what a
package contains* — are on opposite sides of the app. Building a maintenance
package means the creator on one dashboard, the catalogue it prices from in a
config editor, and the Stripe price on a tab inside the cohort screen.

### The destination

One admin route, `pricing-and-packages`, with two panes:

- **Catalogue & prices** — `PricingOverview` and `PlanTierAdmin` exactly as they
  render today, moved, not rewritten.
- **Packages** — `MaintenancePlanCreator`/`Editor` beside the `maintenance-config`
  catalogue they price from, so composing a package and pricing it are the same
  screen.

`CohortManagement` keeps Territory-Based and Advanced Plans and loses the
Pricing tab. Everything else in the table becomes a pointer, the way the Owners
dashboard Plans tab already is.

### Order, each step shippable on its own

1. **The route and the move.** New `pricing-and-packages` route in the admin
   list (`App.tsx:925`), rendering `PricingOverview`. Delete the Pricing tab
   from `CohortManagement` and default it back to `'territory'`. Repoint
   `PricingAttentionBanner` (`:85`) and the three signposts from `d2b9d8cb6`.
   Nothing new is built; this alone answers the complaint.
2. **Packages join it.** `MaintenancePlanCreator` and `MaintenancePlanEditor`
   render in the second pane. Their current mounts become pointers — the
   editor currently living *inside* `SubscriptionPlans` is the duplicate most
   worth collapsing, since that screen is also customer-facing.
3. **The catalogue beside the builder.** The `maintenance-config` editor joins
   the Packages pane. A package built against a catalogue nobody can see from
   the same screen is how the 15-add-ons-with-no-price state happened.
4. **Then, and only then, the invariant.** With one screen owning both halves,
   the "cannot be bought" warning this document's Phase 1 describes can cover
   packages too, not just tiers.

### Explicitly not in this phase

- **No data model change.** This document already concluded it: *"a UI problem
  rather than a data problem"*. The money spine decision stands, and the
  superseded `plan_tier:content:*` records stay superseded.
- **Not `catalog-pricing`.** That is store/product pricing, a different domain.
- **Not the subscription defects.** D1–D7 in
  `tasks/subscriptions-audit-2026-11-30.md` are about what bills; this is about
  where the controls live. They do not block each other.
