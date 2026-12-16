# Phoenix Studio 3.0 — what this repo already has

Eric shared the 3.0 blueprint on 2026-12-15. Its own first instruction is
"inspect the repository... report current state, gaps, assumptions and phase
plan" — which is also CLAUDE.md §13. This is that survey, done before any of it
is built or planned further. **Nothing in the blueprint has been implemented
from it. No code was written for 3.0.**

## The headline

Most of the marketing half of the blueprint already exists here as screens, and
**almost none of it has ever run**. That is the same fault §13 was written for:
built, reachable or not, and never used looks identical to absent.

## Already built — surface

| Blueprint section | What is already in this repo |
|---|---|
| 04 Studio / before-after flow | `components/contentstudio/ContentStudio.tsx`, `BeforeAfterCreator.tsx` — the blueprint's named flagship journey |
| 08 Photo editing | `AdvancedPhotoEditor.tsx`, `AdvancedCanvasTools.tsx` |
| 10 Brand system | `CompanyBrandingCenter.tsx`, `EnterpriseBrandCreator.tsx` |
| 07 / 23 Ad creative | `ProductAdCreator.tsx`, `ProductAdCreatorClient.tsx`, `AdvertisingHub.tsx`, `AdPlacementShowcase.tsx` |
| 10 Campaigns | `pages/AutopilotCampaigns.tsx`, `MarketingAutomation.tsx`, `CampaignPage.tsx`, `MarketingHubLandingPage.tsx`, `pages/marketing/` |
| 25 / 28 Channels | `SocialMediaHub.tsx`, `SocialMediaManager.tsx`, `SMSMarketing.tsx`, `social-oauth` edge function |
| 23 SEO / content | `pages/AiSeoEngine.tsx`, `EnterpriseContentCenter.tsx`, `ContentPackageGenerator.tsx`, `ContentApprovalWorkflow.tsx`, `ContentDistributionManager.tsx` |
| 29 Motion studio | `pages/VideoStudio.tsx`, `AIVideoUpload.tsx`, `AdvertisingVideoReel.tsx` |
| 09 Marketplace | `pages/MarketplaceAdmin.tsx`, `CustomerMarketplace.tsx` |
| 24 Agent framework | `supabase/functions/server/agentRegistry.ts`, `capabilityRegistry.ts`, `scheduledRegistry.ts` |
| 13 / 37 AI metering | `ai_call_log` table — actor, agent, provider, model, tokens, `cost_cents`, outcome |

`capabilityRegistry.ts` already declares `marketing-command`, `campaigns`,
`social-media`, `email-marketing`, `sms-marketing`, `content-center`,
`video-studio`, `ad-studio`, `seo`, `promotions`, `coupons`, `referrals`,
`loyalty`, `cart-recovery`, `product-catalog`, `store`, `orders`,
`blueprint-analysis` — 80-odd capabilities in total.

## Has it ever written a record — production, 2026-12-15

Live kv rows, the whole marketing surface:

| prefix | rows | latest |
|---|---|---|
| `ad_stat` | 98 | 2026-12-16 |
| `social_oauth_state` | 5 | — |
| `content_studio` | 3 | 2026-12-07 |
| `branding_profile` | 1 | — |
| `ad_campaign` | 1 | **2026-08-20** |
| `ad_creative` | 1 | **2026-08-20** |

`ai_call_log`, every agent that matters to the blueprint:

| agent | calls | last | spend |
|---|---|---|---|
| `marketing-assets` | 4 (1 failed) | 2026-11-19 | $0.00 |
| `social-media` | 1 | 2026-11-11 | $0.00 |
| `video-studio` | 1 | 2026-11-11 | $0.00 |
| `design-assistant` | 1 | 2026-12-05 | $0.03 |

For contrast, what people actually use: `phoenix-ears` 210 calls,
`phoenix-chat` 193, `phoenix-voice` 143, `ai-floorplan` 38,
`blueprint-analysis` 23, `quote-generator` 17, `receipt-reader` 14,
`trash-estimator` 13. **Total platform AI spend since November: about $9.90.**

So the blueprint's economics — $5.15 of inference per Business subscriber per
month, 64-68% contribution — are a hypothesis about usage this platform has
never seen. One real customer month would tell us more than the model does.

## Genuinely absent

1. **The editable scene format and a real graphics editor.** Neither Fabric.js
   nor Konva is installed (every `fabric` grep hit is an unrelated word). There
   is no versioned scene schema, no layout compiler, no deterministic worker
   render, no PDF/print export path for designs. This is the blueprint's actual
   new primitive and the one thing nothing here substitutes for.
2. **Metered AI credits.** `ai_call_log` records cost after the fact; there is
   no wallet, reservation, settlement or ledger. Section 13's reserve/settle is
   real work.
3. **Print-on-demand.** Printful/Printify appear in ~3 files; no catalogue sync,
   preflight, proof or order state machine.
4. **Template marketplace with a rights registry** — `MarketplaceAdmin` exists;
   licences, payouts, moderation do not.
5. **fal** as a provider. The platform runs OpenAI + Anthropic.

## Where the blueprint conflicts with this codebase

- **Section 12's schema** proposes `workspaces / projects / revisions /
  wallets / jobs` as new tables. This app keeps its state in
  `kv_store_57095a78` behind the pipeline, with cohorts as the money spine.
  Adopting section 12 wholesale creates a **second system of record** — against
  [[pipeline-is-the-spine]] and [[cohorts-are-the-money-spine]]. A scene store
  can be new; billing, customers, orders and subscriptions must not be.
- **Section 14 prices OpenAI + fal.** Extend the existing `ai_call_log` cost
  path rather than introducing a parallel price catalogue.
- **Sections 32 and 15 propose two different tier ladders** ($14.99/29.99/59.99/
  149.99 vs /14.99/29.99/79.99), and both differ from the cohort plans already
  selling. Cohorts decide, not a document.
- **Section 29's website studio** overlaps the Exchange and the existing portals;
  [[dont-restyle-portals-or-landing-page]] stands.

## Recommendation

Two candidate first moves, and they are not the same job:

**A. Prove the surface that exists.** Take `ContentStudio` +
`BeforeAfterCreator` + `CompanyBrandingCenter`, find out whether each is
reachable and what happens when it runs, and get one real Black Phoenix
before/after ad produced and posted. Cheap, days not weeks, and it tells us
whether the marketing half needs building or wiring. §13 says this is the
default.

**B. Start the editor engine.** Gate G0 only: the Fabric/Konva bakeoff on
identical fixtures, the versioned scene schema, an ADR, and nothing else. This
is the genuinely new primitive and the long pole.

A then B is the order the blueprint's own gates imply. Doing A first may
materially change what B needs to be.

**Not now, on Eric's own standing rules:** paid ad spend, public website
hosting, creator payouts, stock-library integration, and any schema that
duplicates cohorts or the pipeline.

## Step A findings — 2026-12-15

Eric chose A, "prove what exists first". Traced the three components.

### 1. Before & After creator — built, reachable, fed, never pressed

- **Reached** at Content Center → the `before-after` tab
  (`EnterpriseContentCenter.tsx:2071` nav entry, `:2133` render). The page is
  routed under four keys: `enterprise-content-center`, `content-center`,
  `ad-studio`, `marketing-command`. **Not** behind an early return.
- **Server exists**: `/content-studio/ad-direction` (`content-studio.tsx:1487`),
  `/pick-before-after` (`:1673`), `/package` (`:738`), `/brand-kit`, `/plan`,
  `/compose`, `/repurpose`. Router mounted at `index.tsx:2480`.
- **It has material**: 38 gallery rows of job photographs.
- **It has produced nothing**: `content_studio%pack%` = **0 rows**,
  `content_studio%plan%` = **0 rows**. Three brand kits have been saved, which
  is the only part of the studio anyone has used.

So it is not absent, not unreachable and not broken plumbing. Nobody has ever
pressed it. That is a one-click question, and only Eric can answer it: open
Content Center → 🪄 Before & After, pick a job, generate, and see what happens.

### 2. Content Studio tab — same page, same story

`ContentStudio.tsx` renders on the `content-studio` tab (`:2142`). Its AI
planner writes `content_studio:<company>:plan`; there are none.

### 3. CompanyBrandingCenter — in the bundle, not on the screen

Imported at `OwnersDashboard.tsx:58` and **rendered nowhere**. The brand system
people actually reach is `components/branding/BrandingHub.tsx`, inside
`PortalGlobalSettings.tsx:700`. So §10's "brand system" already exists twice
over, plus the content-studio brand kit, plus the `branding_profile` kv rows —
four surfaces, one of them dead.

## Defects found while proving it

1. ~~The content studio spends with no ledger entry.~~ **WRONG, and
   corrected 2026-12-15 before any code was written.** `content-studio.tsx:18`
   imports `beginAiCall, recordedOpenAIFetch, ledgerContextFor` from
   `aiLedger.ts`. `aiJson` opens a ledger row around every generation
   including the provider fallback (`:196`); the image and speech paths use
   `recordedOpenAIFetch` (`:914`, `:1071`, `:1143`, `:1572`, `:1725`);
   `openaiJson` is a plain `fetch` *deliberately*, with a comment at `:236`
   explaining that recording there too would write two rows per generation.
   `assertAiAllowed('content-studio')` and `aiSpend` reserve/refund are also
   in place.

   The original claim came from grepping for `logAi|aiCallLog|ai_call_log`,
   none of which is what the helper is called. **Lesson: grep for the import,
   not for the name you expect it to have.**

   What this changes: `ai_call_log` holds 692 rows, **0** for agent
   `content-studio` and **0** in the `render` bucket. The instrument was
   already fitted, so zero rows is not missing instrumentation — it is
   affirmative evidence that the feature has never run. That makes the "never
   pressed" finding stronger, not weaker, and means there is nothing to build
   before Eric can test it.
2. **A 51 KB merge artifact is committed in `src/app/components`:**
   `EnterpriseBrandCreator.tsx~1b95ab06 (Fix_ Add timeout and checkpoints to
   prevent infinite save spinner)`, dated 9 August. No file can import that
   name, and there is no plain `EnterpriseBrandCreator.tsx` — so it may be the
   only copy of that work. **Left in place deliberately; needs Eric's call.**

## What it produces when pressed — read from the code, 2026-12-15

The browser extension is not connected to this session, so the button could not
be pressed from here. The next best question — what it will produce — is
answerable from the code, and the answer decides A vs B.

**The creative direction is genuinely editable.** `/content-studio/ad-direction`
is explicit about it: *"Everything it answers lands in the controls as a
starting point — the pair, the layout, the headline — and every one of them is
then draggable, swappable and editable. Nothing here exports, uploads or
posts."* The model picks an index into the photo array it was sent, an
out-of-range index throws the whole direction away, and with no supplied facts
it is told to leave the headline empty rather than invent a testimonial. That
is the blueprint's "AI as a designer, not a flattened image generator" — and it
already works that way.

**But the artwork it saves is a flattened PNG and nothing else.**
`saveToLibrary` (`BeforeAfterCreator.tsx:785`) does
`canvasToBlob(canvas, 'png')` and posts that one file to `/media/upload` with a
title and a category. The spec it was composed from — layout archetype, both
framings, the labels, the brand toggle, the headline, the size — lives in React
state and **is never persisted anywhere**.

So the consequence, regardless of whether the button works:

- a design cannot be reopened, re-edited, re-sized or re-exported
- tomorrow's version of the same ad starts from zero
- there is no project, no revision, no scene — only pixels in a library

**This is §06 of the blueprint, stated as a measured fact rather than a
proposal.** The one creative tool this platform actually has throws away
everything except the raster. That is what the editable scene format is for,
and it is why B is not optional: A proves the AI direction is good; B is what
makes the output an asset instead of a screenshot.

### BUILT AND DEPLOYED, 2026-12-15

Eric: *"build that"*. Done — server version **1030** from commit `00e706f68`,
verified by reading the deployed bundle rather than trusting the CLI:
`beforeAfterDesign`, `cleanDesign` and all three `/content-studio/designs`
routes are in what is being served. Client pushed to main as `50b075aaf`.

- `supabase/functions/server/beforeAfterDesign.ts` — the whitelist, as a pure
  module, with `tests/beforeAfterDesign.test.ts` (13 assertions) comparing its
  layouts, sizes and anchors against the client's own types so the two cannot
  drift apart silently.
- `POST/GET/DELETE /content-studio/designs` beside `/packs`, inheriting the
  router's staff wall and company scoping. Re-saving updates in place.
- **Save design / Update design** beside Save to library, and a *Saved designs*
  row that reopens one.

Deployed server first, then the site, so the new buttons never called routes
that did not exist yet.

The photograph links are signed gallery URLs with a seven-day life: an older
design restores its layout with empty panes and says so explicitly rather than
showing a blank canvas.

### Superseded — what the build was

#### Recommended smallest next build

Persist the spec beside the PNG. `renderBeforeAfter` already takes a
`RenderInput` (`src/app/lib/beforeAfterRender.ts:141`) that IS the document —
layout, framing, labels, brand, size. Saving that object with the media row,
and loading it back into the controls, would make the existing creator
re-editable without any new editor, any new library, or any scene schema.
A day's work against the blueprint's multi-week §06, and it would tell us
whether re-editing is the thing customers actually want before the general
format gets designed.

## Status

Step A traced, and the one code change it looked like it needed turned out to
be already built. Waiting on a single real run of the Before & After creator,
which needs Eric's hands. When he presses it the ledger will record it under
agent `content-studio` with its real cost — that is already wired.
