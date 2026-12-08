# PLAN (vision, not approved) — one app-store app: the junk pricer and a construction capture camera, both feeding this platform

Eric, 2026-12-07: *"i would like you to be a visionary.. plan only right now i
want to be able to add a app store app that can hold the pricer for the junk
remover but also add a construction pic and video recorder to have people be
able to get a estimate for additions, adu builds to home renovations. i want
that app to connect some how to this app is it possible and what does this look
like?"*

**Answer: yes, and most of it is already written.** What does not exist is a
*shell* that the App Store and Play Store will accept, and a *media pipeline*
that survives a phone pointed at an eight-minute walkthrough video.

---

## 1. What already exists (checked, 2026-12-07)

### The junk pricer — live, end to end

| piece | where |
|---|---|
| customer pricer page | `src/app/pages/JunkPricer.tsx`, `pages/JunkQuoteLink.tsx`, `pages/MyEstimate.tsx` |
| portal panel | `components/portals/TrashEstimatePanel.tsx` (the `trash-estimate` tab) |
| the estimator itself | `supabase/functions/server/trash-estimator.tsx`, mounted at `/make-server-3eae23a6/trash-estimator`; `POST /read` runs the model over the images |
| no-account use | `anonPricer.ts` — two exact-match public paths, hashed-IP **per-IP and per-day** ceilings, because an estimate is two model passes over up to twelve images and is the most expensive request this server makes |
| claim it later | `POST /trash-estimator/confirm-anonymous` — an anonymous estimate becomes an account's estimate |
| the $20 deposit | `junkDeposit.ts`, under its own `/junk-deposit/` prefix; amount and terms are server constants, never from the browser; no card surcharge, deliberately |
| shareable links + QR | `junkLinks.ts`, `lib/brandedQr.ts` |
| the owner's view | `JunkEstimatesPanel`, `JunkLinksPanel`, `JunkPricerActivityPanel`, `TrashRatesPanel`; rates live in `trash_rates:global` |

**Nothing about the junk pricer needs rebuilding.** A phone app shows this.

### Construction capture — the components exist and are already wired

All of it hangs off the `design-center` route (`DeckDesigner.tsx`):

| piece | what it does |
|---|---|
| `HouseCapture.tsx` | already opens the phone camera — `capture="environment"` for stills **and video** — then `POST /house-capture/analyze`, `/render`, `/looks` |
| `RoomCapture.tsx` | the inside |
| `DocumentScanner.tsx`, `BlueprintImport` | a drawing becomes the plan |
| `FloorPlanEditor`, `FloorPlanMeasurementsPanel`, `SurfaceTakeoffPanel` | trace, measure, take off |
| `SystemsLayer` | electrical and plumbing placement |
| `AlignAndRender` | the photoreal pass |
| `ScopeQuotePanel` | the whole multi-trade job priced as **one** number, into the quote editor and the pipeline |
| `AdditionPanel.tsx` | additions specifically |

`tasks/addition-quote-from-the-design-centre.md` already concluded: *"the answer
is yes, and nothing needs building. What has never happened is anybody running
it."* An ADU or a renovation is the same chain.

### The transport is already phone-shaped

- Media goes **client → Supabase Storage directly** (`project-photos`,
  `project-videos`, both private), stored as `storage://bucket/path`, and every
  read is signed by `mediaSigning.ts`. Large files never pass through the edge
  function. This is exactly what a native app needs.
- Auth is **Supabase bearer tokens** (`lib/apiConfig.ts`), which a native client
  can hold. See the warning in §5.
- `public/manifest.json`, `public/sw.js`, `pwa-icon-192/512.png` and
  `apple-touch-icon.png` already exist — the site is already installable.
- There is **no Capacitor, Expo or React Native dependency** anywhere.

---

## 2. The shape I recommend

**One codebase. A dedicated mobile surface inside this app, wrapped by
Capacitor for the two stores.**

```
                  +--------------------------------------+
   App Store  ->  |  Black Phoenix (Capacitor shell)     |
   Play Store ->  |  native camera - offline queue -     |
                  |  push - universal links              |
                  +---------------+----------------------+
                                  | loads
                  +---------------v----------------------+
                  |  /m/* - the field surface            |
                  |  two things only:                    |
                  |   1. Junk Pricer  2. Project Capture |
                  |  built from the components above     |
                  +------+--------------------+----------+
       media direct to   |                    | JSON
       private storage   |                    |
                  +------v---------+  +-------v-------------------+
                  | project-photos |  | make-server-3eae23a6      |
                  | project-videos |  | /trash-estimator/read     |
                  +----------------+  | /house-capture/*          |
                                      | /ai-floorplan/*           |
                                      | /quote/price-lines        |
                                      +-------+-------------------+
                                              |
                                      +-------v------------+
                                      |   THE PIPELINE     |
                                      |  one job identity  |
                                      +-------+------------+
                      quote editor - design centre - schedule - invoice
```

### Why not the three alternatives

- **PWA only ("add to home screen").** Cheapest, works today, but it is not *in
  the store*, which is what was asked for, and iOS gives a web app no reliable
  background upload and no real push.
- **A separate React Native / Expo app.** A second pricer, a second capture
  flow, a second set of rules about money — the exact thing
  [[repair-dont-duplicate]] and §13 of CLAUDE.md forbid. Six duplicated
  features in one day is the measured cost of that instinct here.
- **Wrapping the whole dashboard.** Apple rejects "our website in a box"
  (guideline 4.2, minimum functionality), and the owner dashboard at 390px is
  not the product anyway. The app is a **field tool**: capture and price.
  Everything else links out to the site.

### Why Capacitor specifically

One React codebase, one deploy, one set of business rules — and it provides the
four native things that *earn* the store listing: real camera and gallery
access, a background upload queue that survives the app closing, push
notifications, and universal links so `theblackphoenixcompany.com/junk/<token>`
opens in the app.

---

## 3. What the customer actually experiences

### Junk, in under a minute, with no account
Open, *what needs to go?*, shoot the pile and the access path and the close-ups
the estimator already asks for, get a real number and the $20 booking button.
No login until they want the account discount, and the anonymous estimate is
claimed by `confirm-anonymous` when they make one.

### An addition, an ADU, a renovation — **guided** capture
This is the new idea, and the one worth building. The phone does not say "upload
photos". It **directs the shoot**, because the quality of the estimate is
entirely the quality of the capture:

1. *Stand at the street and film the front, slowly, left to right.*
2. *Now each corner of the house.* (a progress ring per elevation)
3. *The wall the addition touches, straight on, whole wall in frame.*
4. *Inside: each room corner, and the ceiling.*
5. *The electrical panel. The water heater. Where a truck can park.*
6. A tape measure or a door for scale, once, so the model has a reference.

Every step is a checklist item that can be re-shot, and the pack is not sendable
until the required ones are green — the same refusal `ScopeQuotePanel` already
makes about missing subcontractor numbers. That pack lands as **one job** in the
pipeline, becomes a work request, and opens in the Design Centre as a project
the existing chain already knows how to price and render.

### The crew, later (phase 5, nearly free once the camera exists)
Punch-in photo, progress reels for the content centre, receipts into the job
tracker. `tasks/job-tracker-hours-and-receipts.md` is already waiting for this.

---

## 4. Phases

| # | What | Ships value on its own? |
|---|---|---|
| **0** | **Verify before building.** Has the junk estimator ever read a photo in production (`ai_call_log`)? Does a `trash_demo` work request reach it, or still only the description text? Is `sw.js` registered and current? | yes — tells us whether anything is broken |
| **1** | `/m/*` field surface in this app: junk pricer + guided project capture, assembled from the existing components. No new estimator, no new pricing. | yes — works in mobile Safari the day it ships, store or no store |
| **2** | **A media pipeline for real phones.** Resumable upload into the private buckets, HEIC decided from bytes and converted on device, server-side frame sampling from video (a capped number of frames, never the file, to the model), per-device daily quota reusing `anonPricer`'s day-key pattern. | yes — fixes large-video intake everywhere |
| **3** | **The construction read.** Capture pack to scope lines to a pipeline draft to a Design Centre project. Reuses `/quote/price-lines` and `ScopeQuotePanel`; writes no second estimator. | yes — the actual product |
| **4** | **Capacitor shell, iOS + Android.** Native camera, offline queue, push, universal links, privacy strings, store listings, review notes. | the ask |
| **5** | Crew uses: punch-in photos, progress reels, receipt capture. | yes |

Phase 1 alone is most of the visible product. Phase 4 is what puts it in a
store. Phase 2 is the only part that is genuinely hard engineering.

---

## 5. The things that will bite, named now

1. **Apple 4.2 — minimum functionality.** A wrapped website is rejected. The
   native camera, the offline upload queue, push and universal links are not
   polish, they are the entry ticket. Plan the submission around them.
2. **In-app purchase.** The $20 junk deposit and any job payment are *services
   performed in the physical world* — Stripe is permitted and no 30% applies.
   **But a platform subscription sold inside the app is a digital good and would
   owe Apple 30%.** So the app sells deposits and jobs only; portals, the
   content centre and add-ons stay on the web. That has to be true in the UI,
   not merely in intent, or the whole app sits in review.
3. **Model cost.** An estimate is already the most expensive request this server
   makes. A phone makes it trivial to send forty photos and a long video. Frame
   sampling caps and a per-device daily ceiling go in **with** phase 2, not
   after, and we should price one estimate before any marketing push.
4. **The HttpOnly cookie migration** (`tasks/jwt-into-httponly-cookies.md`)
   collides with a native client — a native fetch cannot hold a browser's
   HttpOnly cookie. The native path must stay bearer plus secure device storage,
   and that gets decided before the migration lands rather than discovered by
   it.
5. **iPhone first** — HEIC, tap targets and the camera are where this gets
   tested ([[eric-tests-from-an-iphone]]).
6. **This app is live.** Everything above is additive: new routes, new records,
   no write to an existing customer's quote or job. Schema changes get tested
   off production first.
7. **The store accounts are Eric's to open** — Apple Developer (about $99/yr)
   and Google Play (about $25 once), plus a privacy policy URL (exists:
   `pages/PrivacyPolicy.tsx`) and camera/photo usage strings.

---

## 6. Open questions for Eric

1. **Both stores, or iPhone first?** iPhone first is cheaper and matches how it
   will be tested.
2. **One app or two?** One "Black Phoenix" app with two tiles (my
   recommendation), or a thin standalone "Junk Pricer" app that is pure
   lead-generation and advertises the rest.
3. **Does the app carry the employee side at launch** (punch-in, receipts), or
   is it customer-facing only until it is in the store?
4. **A paid render from a phone capture** — allowed, or does
   [[dont-spend-a-render-on-an-unfinished-model]] mean a phone pack must reach
   the Design Centre and be completed first? I read it as the latter.

**Nothing in this file is approved and no code has been changed.**
