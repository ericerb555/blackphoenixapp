# AUDIT — Black Phoenix Builds platform, 2026-12-20

Phase 1 of the six-phase brief. **No code was changed to produce this.** Every
number below was read from the live Supabase project or from the file it names.

---

## FIRST, THE PREMISE

The brief opens: *"This repo is a Figma Make export with many placeholders."*

**It is not, any more.** It is a live platform with customers in it. The
evidence, all of it from production today:

| | |
|---|---|
| automated tests | **5,932 passing**, 0 failing |
| typecheck | app 275 / server 82 standing errors, held at a baseline |
| render smoke | 393 pages render, 0 throw |
| deploy targets | three, live: Vercel (site), `make-server-3eae23a6` (API), `stripe-webhooks` |
| real records | 11 junk estimates, 4 work requests, 8 pipeline items, 4 quotes, 5 payments, 123 products, 25 portal-access rows |
| real AI usage | 692 ledger rows, £/$ costed per call — `phoenix-ears` 210 calls, `phoenix-chat` 193, `phoenix-voice` 143 |
| real money | a signed quote with a **$17,000 deposit paid**, and live-Stripe test orders placed by Eric's own family |

Reading this as a placeholder export would cause the exact failure the
repository's own rules were written for: building a second copy of something
that already works. That has happened six times in one day here before, which is
why CLAUDE.md §13 exists.

So this audit answers three questions per module, not one: **is it reachable,
is it on Supabase or fake data, and has it ever written a record.** "Built and
never used" looks identical to "absent" from the outside, and the difference
decides whether the next phase is building or wiring.

---

## HOW THE PRICING TOOL CALCULATES A PRICE

Asked for explicitly, so here it is end to end. The rule the whole path enforces
is **the model observes, code computes** — nothing ever asks a model what
something costs.

### 1. The read (`/trash-estimator/read`, `trash-estimator.tsx`)

Photographs — and video frames — go to a vision model **twice**: once to read
the pile, once to verify the count and drop what it cannot see. For each item it
returns a name, a count, a material class, and a volume range in cubic yards it
would defend. It is also asked what it **could not see** (the back of the pile),
which is carried as `unseenCuYd`.

### 2. The takeoff (`trashTakeoff.ts`)

Quantities become money, three times over — low, likely, high — rather than once
with a percentage bolted on. *"A flat ±15% dressed up as analysis is a worse lie
than a wide honest band."*

For each band:

```
volume      = observed cu yd at this band
            + unseen (0 at low, half at likely, all at high)
            + demolition debris

haul hours  = (volume ÷ 3 cu yd per crew-hour) × site-condition factor
labour      = (haul hours + demo crew hours) × $40/hr

disposal    = Σ per material class: cu yd × tons-per-cu-yd × $/ton
              (mixed household $110, wood $95, drywall $105,
               concrete/masonry $38, yard waste $45;
               metal, mattresses, appliances, electronics and tyres are
               $0/ton and priced per piece as surcharges instead)

trips       = ceil(volume ÷ 15 cu yd truck) × $85

subtotal    = labour + disposal + trips + fixed surcharges
price       = max(subtotal, $125 minimum) + travel
```

**Travel** is `(miles − 15 included) × 2 (round trip) × $/mile`, and it is
deliberately **outside** the minimum and **flat across all three bands** — the
distance to the job is the one figure that is actually known, so widening it
would be inventing doubt to look careful. `travelPerMile` is **$0 until Eric
sets one**, so no mileage is charged today.

Unseen volume only ever widens the range **upward**: what we could not see
cannot make a job cheaper.

### 3. What the customer sees

A range at once — Eric's call, 2026-11-14 — with the office confirming it.
Every line carries `from` (the observation it came from) and `assumed`, so a
wrong number traces to a wrong reading rather than to arithmetic.

### 4. Where the rates live

`trash_rates:global`, editable by administrators at `GET/POST /rates`, falling
back to `STANDARD_TRASH_RATES` above. **As of today those rates and the service
radius are scoped per company**, so a future territory licensee cannot move
Black Phoenix's numbers (`serviceAreaScope.ts`, 8 tests).

**The AI key is already server-side only** and has always been: the browser
never holds it, every call goes through `recordedOpenAIFetch` / `recordedAnthropic`,
which check a kill switch before the request and record the spend after it.

---

## MODULE BY MODULE

### Auth — works end to end, on Supabase

Supabase Auth, with one rule that matters: **authority is read from
`app_metadata` and nowhere else** (`trustedRole.ts`). `user_metadata` is writable
by the signed-in person from the browser, and eleven checks used to read it —
any customer could have named themselves an administrator. Two tiers: staff, and
the narrower admin set that guards customer data.

- 25 portal-access rows, real sign-ins daily.
- **Fixed 2026-12-15:** four `/admin/users` routes gated on a permissions record
  nothing writes, so they answered 403 to everybody including the owner — and
  would have granted nothing if they had worked. Removed; `POST /team/members/role`
  is the one path that changes a role.
- **Missing:** nothing blocking. Per-feature permissions do not exist and nothing
  pretends they do.

### Photo-to-quote pricing tool — works end to end, on Supabase

Reachable at `/junk-pricer`, in the customer portal, off a QR link and from
service scheduling. 13 model reads, 11 estimates stored, newest 2026-12-04.
Confirmed estimates become work requests → pipeline → quote (`estimateToRequest.ts`).

- **Missing:** `travelPerMile` is $0, so distance is computed and never charged.
  Surcharge figures come from `hazardRules.ts` until Eric sets his own.

### CAD / deck designer — works, deepest module, lightly used

`DeckDesigner.tsx` is 2,203 lines; `deckStructural.ts` does prescriptive sizing
against **AWC DCA 6** and already blocks what it cannot size: *"the joist and
beam spans in this design are no longer covered by prescriptive tables and must
be re-checked by an engineer."* There is a permit packet, a load-analysis panel,
a design assistant, and a deck-survey agent that reads an existing deck from
photographs and counts joists, risers and footings.

- 11 deck/design records stored.
- **Phase 5's engineer-review rule is half-built already**: design load drives
  the block, and `groundSnowPsf` is carried through `deckStructural.ts` and the
  assistant prompt. What is missing is the **town → ground snow table** (so
  Merrimack NH's 60 psf is known by name) and the over-30-inch and
  attached-to-house triggers as explicit rules.

### The Phoenix Exchange — works, real data, standalone

Postgres, not kv: `exchange_territory`, `organizations`, `organization_territory`,
`exchange_demand_event`, plus claim, deal and category tables with RLS.

| | |
|---|---|
| towns compiled | 5 — Manchester 899 businesses, Hudson 166, Salem 145, Pelham 55, Windham 48 |
| business ↔ town links | 1,313 |
| demand events (unmatched searches) | **416** |

Coverage is **category × distance**, written once in `exchangeCoverage.ts`:
holding "Roofing" matches a request for `roof-repair`, and **no coordinates
means no match** — an unknown business is not everywhere.

- **Missing, and it is one arrow:** out-of-area work is *detected* and flagged
  but never routed. 0 bid requests have ever been created. Eric's decision of
  2026-12-20 — **one licensee per town per trade** — is now built as a rule
  (`territoryLicence.ts`, 12 tests) with no writer yet.

### Ecommerce store — built, Stripe wired, barely used

`PublicStore.tsx` is 2,354 lines; there is a catalogue admin, digital product
pages, abandoned-cart tooling and `StripeCheckout`. The server names Stripe 223
times and `stripe-webhooks` is deployed as its own function.

- **123 product rows. 1 order.**
- **Missing for Phase 6:** order confirmation emails are the weak link — see the
  delivery note below — and digital download fulfilment for deck plans does not
  exist yet.

### Portals — work, on Supabase

Customer, vendor, subcontractor, landlord, tenant, advertiser, investor and
territory, each with its own view, application and onboarding. Invitation
authority follows the real-world relationship: a tenant is invited by the
landlord, not by Black Phoenix.

- **Missing:** `TerritoryPortalView` is complete and has **never had a
  licensee**; the territory application has never been submitted.

### AI assistant — works, and is the most-used thing here

Phoenix: chat 193 calls, transcription 210, speech 143. 38 agents are declared
in `agentRegistry.ts`, each with its route, the screens that call it, and
whether Phoenix may invoke it. A global kill switch is asserted before every
model call and the spend is recorded after it.

- **Missing:** **12 of the 38 have never run once** — declared 2026-12-15 and
  confirmed silent. Three of those were unreachable until 2026-12-15 because no
  screen linked to them.

---

## STILL A PLACEHOLDER, OR BUILT AND NEVER PRESSED

1. **Twelve AI agents with zero ledger rows** — advertising, bid-intake,
   content-studio, creative-studio, house-capture, marketplace, page-pilot,
   plan-catalog, project-vision, property-inspections, seo-engine,
   store-ai-pricing. All reachable now; none has ever answered.
2. **SMS has never sent.** The Bird sender is not registered for A2P 10DLC
   (E12014). Every text now writes an `sms_log:` row saying so, which it did not
   before 2026-12-15.
3. **Email delivery outcomes are blind.** `resend-webhooks` is deployed and
   verifies its signature, but the endpoint is **not registered in the Resend
   dashboard** — 79 send rows, 0 with a delivery result. Eric's action, one
   dashboard field.
4. **`CompanyBrandingCenter` is imported and rendered nowhere** — RESOLVED
   2026-12-20, and not by mounting it. `SimpleCompanyManager` is already the
   reachable editor for the same `company_logo_variants` key, and rewrites it
   from the companies table on every load, so a second editor would have been
   silently overwritten. The unused import is removed; see
   `tasks/found-not-fixed.md`. The real problem it uncovered — the logo lives
   in browser storage, so customers see none — is recorded there and is Eric's
   call.
5. **A 51 KB merge artifact is committed** as
   `EnterpriseBrandCreator.tsx~1b95ab06 (…)` with no plain file beside it — it
   may be the only copy of that work. Needs Eric's call.
6. **Out-of-area routing**: flagged, never routed. 0 bid requests.

---

## THE SIX PHASES, AGAINST WHAT IS HERE

| phase | verdict |
|---|---|
| **1 Audit** | this document |
| **2 Shared backend** | **mostly already done.** One Supabase project, one login, one customer profile. The pricing logic is **already** a server-side function with the AI key server-side only — building it again would be a second pricer. What is genuinely missing is **Postgres tables with RLS for leads/quotes/jobs/orders/products/deck_plans**: most of that lives in `kv_store_57095a78` today, which works but is not row-level secured per customer. That is a real migration and worth doing — but as a **move**, not a parallel set of tables. Two answers to "what did this job cost" is the failure mode. |
| **3 Monorepo** | genuinely new. Turborepo with `apps/web` is mechanical but touches the live Vercel deploy, so it wants its own phase and a verified deploy at the end. |
| **4 Junk app** | genuinely new as a native app — **but** check first whether the PWA already is it. `manifest.json` ships `display: standalone` with icons and a service worker, so "Add to Home Screen" already gives a full-screen camera app, sharing this login and this pricer. That is worth one hour of proving before committing to App Store review and a second release pipeline. |
| **5 Deck app** | the engine exists (sizing, permit packet, load analysis). New: the Expo shell, the town→snow-load table, and the three "requires engineer review" triggers as explicit rules. |
| **6 Store** | Stripe, products and checkout exist. New: order emails (blocked on item 3 above), and digital download fulfilment for deck plans. |

---

## WHAT I WOULD DO FIRST, AND WHY

Not Phase 2 as written. The highest-value next step is the part of Phase 2 that
is genuinely absent — **moving the business records into Postgres tables with
row-level security** — because that is the only thing on this list that is both
missing and load-bearing for everything after it: a customer's own quotes, a
licensee's own jobs, and an app signing in from a phone all need rows that are
secured per owner rather than read by key.

Everything else in Phases 2-6 is either built (the pricer, the store's plumbing,
the deck engine) or new surface that depends on that foundation.

**Nothing in this file was changed to make it true. No code was modified.**
