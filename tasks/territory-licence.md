# PLAN (not approved) — selling an out-of-area territory as app access

Eric, 2026-12-20, having asked what to do with out-of-area work: *"what if we
sell the out of area terriotory to some that wants to buy and use the app?"* and
then, deciding what they get: **"it would only be use to the app they are
approved to"**.

So the product is **access to the app, scoped to the territory they are approved
for**. Not the brand, not the leads from Black Phoenix's funnel, not a share of
his customers. A licensee runs their own business on this platform inside their
own patch.

## What already exists for it

| piece | where | state |
|---|---|---|
| the pitch | `TerritoryLandingPage` — its own header reads "Territory Partners / Franchise & Expansion Opportunities" | built |
| the application | `TerritoryApplication`, routed at `territory-application` | built |
| the licensee's portal | `TerritoryPortalView` — pipeline, customers, subcontractors, subscriptions, CRM, deals, referrals, documents | built |
| the role | `territory` is already a CRM contact type AND an account role | built |
| the territory itself | `exchange_territory` — slug, name, state, postcodes, centre lat/lng, status | **real data: 5 towns** |
| who is in one | `organization_territory` — 1,313 links across 1,328 businesses | **real data** |
| what people wanted and could not get | `exchange_demand_event` — **416 rows** | **real data** |
| the money | cohorts, which is where every subscription on this platform belongs | built |

**The territory unit is already decided by the data.** A territory is an
`exchange_territory` row — a town with postcodes and a centre — because that is
what the Exchange already compiles, ranks and matches against. Inventing a
second idea of "territory" for licensing would be the fourth copy of a rule this
codebase has already paid for three times.

Today's five, by how much of the local market is already compiled:

    Manchester NH   899 businesses   active
    Hudson NH       166             hidden
    Salem NH        145             active
    Pelham NH        55             active
    Windham NH       48             hidden

## The blocker, and it is not small

**The platform is single-tenant in the places a licensee would touch first.**
Two verified examples, both of which mean a licensee's ordinary use would change
Black Phoenix's own numbers:

1. **`service_area_settings` resolves by prefix scan, most-recently-updated
   wins, ACROSS ACCOUNTS.** `serviceArea.ts` says so in its own comment: "the
   last thing you saved is the thing that applies". A licensee saving a 25-mile
   radius changes Eric's radius — and with it who the junk pricer tells they are
   out of area.
2. **Junk rates are one global key.** `trash_rates:global`, read by
   `trash-estimator.tsx` at two places and written at one. There is no company
   in the key. A licensee's dump fees would be Eric's dump fees.

Neither is hard. Both are the work, and both have to be true BEFORE a licensee
exists, not after — a pricing error discovered by somebody who has paid for the
app is a refund and a reputation, not a bug report.

The pattern to follow already exists: `companies`, `studioCompany` scoping in
the content studio, and the per-company content library. The question each
setting needs answering is "whose is this?", and the answer is always the
licensee's company, falling back to Black Phoenix's own values so nothing moves
for Eric on the day it ships.

## The slice I would build first

0. ~~The rule itself~~ — **DONE 2026-12-20.** `territoryLicence.ts`, pure and
   tested, holding "one licensee per town per trade" against the units the
   Exchange already compiles (`exchange_territory.slug`, `exchange_category.id`).
   No route, no writer, no billing: nothing live changed, and the rule can be
   argued about in a test rather than discovered against money.
1. **Scope the two settings above per company**, with Black Phoenix's current
   values preserved as the defaults, and a test that proves a second company
   cannot move the first's. Nothing about licensing yet — this is the thing that
   makes licensing safe, and it is worth having regardless.
2. **Approval grants a scope, not a role.** A territory application, when
   approved, writes which territory slugs that account may operate in. The
   portal already exists; what it lacks is a scope to honour.
3. **The subscription through cohorts**, because that is where every price on
   this platform lives. Not a second billing path.
4. Only then: the out-of-area arrow changes meaning — an estimate outside Black
   Phoenix's radius but inside a LICENSED territory goes to that licensee, and
   one in an unlicensed territory still goes nowhere, which is the status quo.

## What is still Eric's to decide

- ~~**Exclusivity.**~~ **ANSWERED 2026-12-20: "one licensee per town per
  trade."** Two keys rather than one, and that is the whole model — a town alone
  would sell Salem once and lock out every trade but the first; a trade alone
  would sell "roofing" across New Hampshire to whoever asked first. Together
  they make a grid with at most one holder per cell. The rule is built and
  tested in `territoryLicence.ts` / `tests/territoryLicence`: what is taken,
  what is free, that a lapsed licence releases its cell, that a holder does not
  conflict with themselves, that holding `roofing` covers `roof-repair` but not
  the reverse, and that two holders of one cell is a refusal rather than a
  choice.
- **What happens to an out-of-area lead before a territory is sold.** Today it
  is flagged and nothing more. The options are: hold it, route it to a
  subcontractor through the Exchange, or use it as the sales evidence for that
  territory. These are not exclusive.
- **Price, and on what basis.** Market average plus ten percent is the standing
  rule for this platform's prices, and nothing here suggests a licence is an
  exception — but a per-territory licence has no obvious market comparison, so
  it is a decision rather than a lookup.

## Not now, deliberately

Anything that lets a licensee see a Black Phoenix customer, quote, cost or
employee. Access scoped to a territory is not access to the company that sold
it, and the customer-data rule — owners and admins of THIS app only — is not
loosened by somebody paying a subscription.

**Nothing in this file is approved and no code has been changed.**
