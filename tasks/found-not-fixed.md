# FOUND, NOT FIXED

Eric's rule, 2026-11-13: *"if you find something it must go on a list to have
fixed or fix it after the task you are doing nothing left behind broken or
unfinished it must be fixed or listed."*

Anything noticed in passing that was not the task at hand goes here with what
it is, where it is, and how it was found. **Delete the entry when it is fixed**
— a list nobody prunes stops being read, which is the failure this list exists
to prevent.

**AND VERIFY AN ENTRY AGAINST THE CODE BEFORE ACTING ON IT.** Four were found
stale in December, each one picked up as open work: `user_permissions` by a
month, the acceptance stamp by seventeen days, the signup "owner" claim and the
Windows-only test failure. Three of those had been fixed by another session that
did not come back to the list. An entry quoting code that no longer exists reads
as a live defect, so the first move on anything here is to check the file it
names — and the last move on anything fixed is to say so here.

This is not the plan files. `phoenix-exchange-plan.md` and the rest hold work
that was *designed*; this holds work that is *broken or half-done*, found by
accident.

---

## DECIDED AND DEFERRED — DO NOT RE-PITCH

### Point-in-Time Recovery: Eric's call, 2026-11-14, "not right now"
He asked what it would take, got the facts, and decided to turn it on later.
Recorded so the next session does not sell it to him again.

**What he has meanwhile:** the org is on **Pro**, which includes the last
**7 days of daily backups**. So the worst case is losing up to a day of
writes, not the database.

**What it would add:** WAL-G archives write-ahead log files roughly every two
minutes on top of a daily physical snapshot, so the worst-case RPO becomes
about two minutes rather than a day. "Any second" is close but not literal —
the archive interval is the floor, and it tightens under write load.

**What it costs:** ~$100/month for 7-day retention, ~$200 for 14, ~$400 for
28. Billed hourly, and NOT covered by the Spend Cap. Enabling it also replaces
daily backups rather than adding to them.

**Prerequisite to check when he does want it:** at least a Small compute
add-on, which PITR requires.

**The gap PITR would NOT close, and the reason to say so when it is enabled:**
it covers the database only. Storage objects are excluded — job photos, logos
and uploaded documents. Restoring the database to Tuesday does not bring back
a photograph deleted on Wednesday. That needs its own answer either way.

---

## WAITING ON A BUSY ENDPOINT, NOT ON ANYBODY

### The frontend does NOT build on Cloudflare, and that pipeline is dead
A Cloudflare Worker named `blackphoenixapp`, connected to this GitHub repo on
`main`, has failed **111 builds**, most recently 2026-11-14, with
`JavaScript heap out of memory` during Vite's "rendering chunks" phase.

**Nothing is broken by this.** The live site is served by Vercel — a request to
`theblackphoenixcompany.com` comes back with `x-vercel-id` and
`x-vercel-cache` behind Cloudflare's proxy — and `deploy.md` says so: *"anything
under `src/` → `git push origin main` — Vercel builds"*. Every deploy today went
out that way and was confirmed live in the browser.

So that pipeline has never shipped anything and nobody has missed it. The
decision is whether it should exist at all, NOT whether to fix its heap limit.
`NODE_OPTIONS=--max-old-space-size=4096` would make it build, but it would be
making a duplicate deploy of the same app from the same branch — two things
publishing one site is a worse problem than one of them failing.

The build itself is healthy: `npm run build` finishes locally in 32-55s and has
been run many times today without memory trouble.

### The ingest path is FIXED and SHIPPED — Overpass is simply busy
Everything we control works, proved end to end on 2026-11-14:

- `api-origin-proxy` deployed from this repo, to its real route
- `/__osm/interpreter` live and gated — 401 without the secret, 405 on GET
- `EDGE_ORIGIN_SECRET` matched on both sides (it never had been; the old
  Supabase digest `81c0b89a…` and Cloudflare's copy were different values)
- the server deployed and calling the proxy
- a tick reaching Overpass through the hop, confirmed by the 401 disappearing

The last tick failed with **522 after 39.7 seconds**, and a direct request from
a laptop at the same moment got 502 with Overpass's own words: *"This Overpass
API server is currently at capacity. All query workers are busy and the request
queue is full. Retry your request using exponential backoff."*

**Nothing to fix and nobody to chase.** The hourly clock is the exponential
backoff Overpass asks for. Hudson is first in its queue — never-compiled sorts
ahead of stale — then Windham, then Salem and Manchester refresh.

**What to check tomorrow** rather than assume: `last_compiled_at` on
`exchange_territory`. If Hudson is still NEVER after a day of hourly ticks,
that is a new problem and the run record will name it.

**2026-12-06, SECOND LOOK: the diagnosis above is out of date, and the cause is
on our side of the hop.**

Measured against the live endpoint rather than inferred:

| asked | answer |
|---|---|
| overpass-api.de, Hudson's `shop` query, direct | **200, 573 elements, 46s** |
| the same shapes, four more times | 34s / 52s / 63s / 70s, all 200 |
| its response headers | `Server: nginx`, **no `cf-ray`** |
| the proxy hop, every tick for weeks | 521 after ~0.5s, or 522 after ~39s |

**Overpass is not behind Cloudflare, so it cannot be emitting 521 or 522.** And
`cloudflare/origin-proxy.js` catches its own subrequest failures and answers
502 with "Overpass could not be reached through the proxy" — so those codes are
not the Worker either. They are Cloudflare's own, for
`api.theblackphoenixcompany.com`, when the Worker does not finish. A query that
takes 34 to 70 seconds cannot be held open through that hop; the 401 this proxy
returns to an unauthenticated probe comes back in 130ms, so the hop itself is
healthy.

So "nothing to fix and nobody to chase" was true on 14 November and has not
been true since. The two read identically from outside, which is why it stood
for three weeks.

**ANSWERED, and the answer is that the proxy is not optional.** A direct
fallback was added purely to find out, and the 01:07 tick on 2026-12-07 said:

```
Overpass refused 406: it refused the request as unidentified
(asked directly, the proxy having failed first)
```

Confirmed from outside, four requests, same query:

| headers sent | answer |
|---|---|
| User-Agent + `Accept: application/json` | 502 (transient capacity) |
| User-Agent only | **200** |
| `Accept` only, **no** User-Agent | **406 Not Acceptable** |
| neither | **406 Not Acceptable** |

So the 406 is the missing agent and not content negotiation. **This runtime
does not send our User-Agent**, Overpass sees an unidentified caller, and the
Worker is the only reason any of this works. That closes the pg_net question
below as well: the answer does not depend on pg_net, because the hop has to
stay regardless.

The fallback was **removed** with its answer recorded, rather than left in
place: it could never succeed, it spent a doomed extra request on a free
endpoint, and its 406 reads as "the Worker is not deployed" when the Worker is
deployed and healthy.

**Done instead: bounded retry, because the refusals are instant.** Measured the
same night — overpass-api.de refuses with 502 in about 350 MILLISECONDS and
answers in 34-70 seconds when it works; three instant 502s arrived minutes
after a successful 35-second query. Its own 502 asks for exponential backoff,
and retrying is cheap exactly because failure is instant: the whole retry
budget is under 20 seconds against a query that costs 34-70 when it succeeds.
Before this, one 502 ended the tick for an hour. 429 and 406 are deliberately
not retried — asking again sooner is the wrong answer to being rate-limited,
and an unidentified caller stays unidentified.

**Also done:** the Overpass phase now has a 150-second budget, checked before
each class rather than after. Four classes at 90 seconds each permitted a
six-minute run, which is longer than an edge function lives — and a run killed
by the runtime reports *nothing*, leaving the scheduled-run row saying
`running` and no entry in the private log.

**DONE, 2026-12-06, on Eric's go-ahead — "fix it".** A town no longer has to
compile in one tick. Each tick fetches whatever fits in 90 seconds, saves the
raw elements under `exchange:ingest:partial:<slug>`, and the next tick carries
on; nothing is written and `last_compiled_at` is not stamped until all four
classes are in hand. Hudson therefore fills over two to four hourly ticks
instead of needing four consecutive fast answers from a busy free endpoint.

The stamp IS the queue mechanism, which is what makes this work with no new
scheduling: an unstamped town stays never-compiled, `pickTownToRefresh` keeps
it at the front (never-compiled first, slug as tie-break, so `hudson-nh`
before `windham-nh`), and the next tick picks the same town again.

Four edges that would corrupt a town rather than merely fail it, each asserted
in `tests/exchangeOverpassHop.test.ts`:

- **Nothing is written while incomplete.** A town built from two of four
  classes has no offices and no amenities and looks finished, because every
  listing in it is real — the shape of fault that cost Manchester 431
  features.
- **A resumed town must match on radius**, or it starts again. Mixing answers
  compiles a town out of two different areas and no count reveals it.
- **Progress goes stale after six hours** rather than being stitched together
  from this morning and tonight.
- **The saved `startedAt` is the first class fetched, not the latest tick** —
  otherwise a town gaining one class an hour never looks stale and the
  staleness guard above would exist and never fire.

A partial tick is a SUCCESS and says "2 of 4 feature classes fetched (shop,
craft), still to get office, amenity". It is reported before the counts,
because "0 new, 0 filled in" is the exact sentence that made eleven weeks of
failure look like eleven weeks of an empty town.

**And the mirrors are not the way out** — see the `overpass.osm.ch` warning
below, which this confirmed again the hard way: `overpass.kumi.systems` and
`overpass.private.coffee` both answer 200 with
`runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base`.
They look alive and serve nothing.

**It also names itself now.** Still failing, and no longer only in a
private log that keeps 2.5 days. The shared scheduled-work ledger went live
this afternoon and the 21:07 tick wrote:

```
exchange-upkeep   error   21:07:04   631ms
  Overpass refused 521: it answered with no usable body.
  It said: error code: 521
```

521 rather than the 522 above — Cloudflare's "web server is down" rather than
"timed out" — so the endpoint is refusing outright now, not merely queueing.
That still reads as Overpass being unavailable rather than anything we control,
and the hourly clock is still the backoff it asks for.

**The difference is that it is now visible without anybody going to look.**
pg_cron recorded that same tick as a success, as it has roughly 1,400 times
since October; the ledger recorded the failure with the upstream's own words,
and `attentionItems` raises it. Three weeks of silence is what made this entry
necessary, and that part is fixed even though the Overpass problem is not.
Nothing here needs doing — it is a note that the next failure will announce
itself.

**The Worker name is reconciled** — `api-origin-proxy`, read off the dashboard
2026-11-14. It had been `blackphoenix-origin-proxy`, a name that has never
existed in the account, and deploying under it would have created a rival
Worker on this route with no `EDGE_ORIGIN_SECRET` and taken the API down. Safe
to run now; the reasoning lives in `wrangler.toml` above the name itself.

**Also confirm first:** `EDGE_ORIGIN_SECRET` must be set on the Supabase side
as well as in Cloudflare, or the ingest throws rather than calling the proxy.

    supabase secrets list --project-ref plzsvzwwcdopnawtiwzm

### Windham and Hudson have never been compiled
Both sit `status: hidden`, `last_compiled_at: NULL`. They are first in the
clock's queue — `pickTownToRefresh` puts a never-compiled town ahead of every
stale one — so they fill themselves once the deploys above land. Listed so that
a town still empty a day later is noticed rather than assumed.

### Salem and Manchester are stale by over a month
`last_compiled_at` 2026-10-06, against `REFRESH_AFTER_DAYS = 7`. Same cause,
same fix. They refresh on their own once the clock works, one town per tick.

---

## FOUND WHILE FIXING THE CLOCK

### Bulk town discovery has no UI at all
`POST /exchange/admin/territories/discover` and `POST .../bulk` are built,
staff-gated and tested. **Nothing in `src/` calls either one.** `ExchangeTowns.tsx`
only reaches `/territories`, `/territories/lookup`, `/admin/health` and
`/admin/health/brief` — so towns can be added one at a time by hand and not in
bulk, which is the bottleneck on coverage. The per-town path (look up → open →
dry run → compile → show) does work.

### A pg_net probe never returned
Request id **54041** — `net.http_get` to Overpass with a User-Agent, fired
2026-11-14 to test whether Postgres can set the header the edge runtime will
not. No row ever appeared in `net._http_response`. Either still queued behind a
degraded endpoint, or pg_net drops a request that outlives its timeout without
recording it. Unresolved, and it matters: if pg_net *can* set a User-Agent it
is a simpler fallback than the Worker hop.

### The cron's HTTP timeout is shorter than the ingest's
`20261106190000_exchange_upkeep_hourly.sql` sets `timeout_milliseconds := 30000`;
`OVERPASS_TIMEOUT_MS` in `exchangeIngestRun.ts` is 90s. A compile that takes
longer than 30s is recorded by pg_net as a timeout even when it succeeded. Not
harmful — the KV run record is the real history — but `net._http_response` will
lie about it, and somebody will read that first.

### `overpass.osm.ch` is an empty mirror — do not "fix" anything by pointing at it
Answers **200 in one second with no data**: `timestamp_osm_base: "118455"`,
`elements: []`, for queries that return results elsewhere. Compiling a town
through it would report success and write zero businesses. Written down because
it looks exactly like the easy fix when Overpass refuses us.

---

## THE EXCHANGE, FROM READING THE PLAN AGAINST THE CODE

### Trial checkpoints are live and there is nothing to convert to
`exchangeTrials.ts` has `CHECKPOINT_MONTHS = [1, 3, 5]` wired into
`exchangeClaimRoutes.tsx`. **The three tiers do not exist.** Sign a founding
cohort now and month 5 fires a conversion prompt with no product behind it, and
month 6 arrives with nothing to sell. Tiers before the cohort, or the cohort
starts later.

### Phase 4 is one tick of eight; Phase 5 is zero of eight
The resident-facing half of the Exchange. Saved-search alerts — which the plan
itself calls the retention mechanism (§9i, *"a saved sheet is an alert, and
that is the retention"*) — and ratings (§9m, §9q, rules written out in detail)
have **nothing built**. Phase 5, the routing and quote engine the plan calls
"the actual product" (§4), is entirely unbuilt.

### Two Black Phoenix listings share a phone number
`dedupeKeyFor` treats `tel:6177100058` as one business, so a future ingest that
meets that number would merge **Black Phoenix Builds** and **The Black Phoenix
Company**. They are separate today only because they were entered by hand. One
needs its own number. (Recorded in the build doc 2026-10-03; repeated here
because it is a live hazard, not a decision.)

### `ensureOrganization` reuses an org without checking its type
Noted in the build doc as the better fix that was not taken: it should reuse an
organisation only when the type matches the one it would create. Today a slug
collision can hand a compiled listing an existing org of another type. Guarded
for the one known source (`collidesWithInviteSlug`), not in general.

---

## MOBILE — P0 IS DONE, THE REST IS NOT

Done and shipped (`ca4db5e84`): iOS field zoom, notched header, `100vw` root,
the two floating widgets, 44px tap targets. What the scan found and P0 did not
touch, measured over 650 components and pages:

### 605 unbreakpointed `grid-cols-N` across 236 files
A fixed multi-column grid on a 390px screen. The single biggest layout defect
by volume. Mechanical to fix — `grid-cols-1 sm:grid-cols-2 lg:grid-cols-N` —
but it wants a codemod plus review in batches, not a blind sweep.

### 16 files put a `<table>` on a phone with no horizontal scroll
No `overflow-x-auto` wrapper, so the table drags the page sideways.

### 2,194 `flex justify-between` rows that cannot wrap
Most are header rows that merely look tight; some collide. Needs eyes, not a
regex — fix the ones that visibly break.

### There is no mobile navigation anywhere
`menuOpen` / `setMenuOpen` is declared at `App.tsx:1381` and **never rendered** —
dead state. The shell header carries only the company selector, role switcher
and sign-out. `UnifiedDashboard` is the only page with a mobile variant. So on a
phone, once you leave the dashboard the only way back is the "Return to Landing
Page" button in the footer.

### Four files in the whole app do any viewport detection
And there is no shared `useIsMobile` hook — `src/app/hooks/` holds two hooks,
neither of them this. Every mobile branch is re-derived.

### No guard against the problem regrowing
Nothing stops a new unbreakpointed `grid-cols-N` landing tomorrow. A check in
`scripts/precommit.mjs` would hold the line while the backlog is worked off.

### Pages that need hand-tuning, worst first
Revenue and field paths, all with zero responsive classes:
`StripeCheckout` · `CustomerQuoteApproval` (1,249 loc) · `SignUp` ·
`RequestServicePage` · `CustomerPortal` · **`ChangeOrderCameraApp`** (1,700 loc,
8 fixed grids — a *camera* app used in the field) · `JobPhotos` ·
`EmployeeMobileApp` · `ExchangeDirectory` (754 loc) · `ExchangeTowns` (737) ·
`ExchangeAccount` (405) · `DirectoryLandingPage` · `PublicStore` ·
`InvoiceBuilder`.

Admin consoles needing card-list treatment: `BidRoom` (2,046 loc, 154 inline
styles, zero responsive) · `SubcontractorSetupWizard` (16 fixed grids) ·
`PropertyRevenueHub` · `AIContentStudio` · `MaintenancePlanEditor` ·
`QuoteToContractEditor` (6,524 loc).

### The 390px sweep ran — what it found that is still open
Run 2026-11-14 against production in a same-origin iframe (a desktop Chrome
window will not go below ~568px and was sitting at 62% zoom, so resizing it
cannot produce a phone viewport — the iframe gets its own real one at 386px).

**Confirmed working on the live site:** store button `display:none`, chat
widget 88px off the bottom (20px + the 4rem lift), and the landing page,
`/login`, `/signup` and `/exchange` all have `scrollWidth <= viewport` —
nothing drags sideways.

**Fixed on the spot** (`926cee5bf`): six Exchange fields still computing under
16px, found by measuring the running page.

**Also fixed** (`fe4f05760`): the Sign In button overlapping the landing hero,
and the third floating control — ThemeManager's colour editor — now hidden on
phones with a safe-area inset.

**Still open from the sweep:**

- **`* { margin:0; padding:0 }` kills every Tailwind padding utility
  application-wide.** `globals.css:70` says this is deliberate and that changing
  it needs Eric's approval, so it stays — but the consequences are not written
  down anywhere people will meet them. `px-6 py-3` on a button does nothing,
  which is why the Sign In control measured 26px tall on the live page, and why
  the 44px `min-height` rule is the only thing that can size a tap target here.
  Every "add some padding" fix in this codebase is a no-op. Worth a line in
  CLAUDE.md so it is learned once rather than per-person.
- **`/exchange` takes several seconds to mount on a phone-sized viewport** —
  long enough that a 45s scripted budget covering three routes timed out and
  froze the renderer. It renders correctly once up (1,401 nodes). Worth a look
  at what it loads before first paint.

**The 44px tap-target rule could not be verified this way.** `@media (pointer:
coarse)` does not match in desktop Chrome, so every "small target" count from
the sweep is the unstyled size, not what a phone gets. Confirming that rule
needs a real device or Chrome's device emulation.

**Only four routes were swept** — the landing page, `/login`, `/signup` and
`/exchange`. The browser profile used was signed in as a platform owner, so
authenticated pages are reachable; the rest of the ~190 pages are unswept.

---

### RESOLVED 2026-11-17 (signup) — two of our own forms asked for a card number and CVV

**Eric: "no card at signup, remove the fields."** Done for the registration
form — the card number, expiry, CVC and billing ZIP are gone, the whole
payment step with them, and the wizard is three steps for every plan. The
hardcoded test card went with the prefill. **Still open: the dead
`EnhancedCheckoutFlow.tsx` below, which nothing imports.** The original
finding follows.

Found 2026-11-17 answering "so this site is safe a secure for customers".

Real payments are fine: `/stripe/checkout/sessions` is created server-side and
the customer types their card on Stripe's own hosted page, so card data never
reaches our servers on the path that actually charges anybody.

These two are not that path.

**`pages/CustomerRegistrationForm.tsx` — routed, at `/customer-registration`.**
It renders a card number field and a CVV field, and `validate()` makes the card
number REQUIRED with a 16-digit check. Neither of the two requests it then
makes — `POST /auth/signup` and `POST /customers` — contains any card field.
The number is typed into React state and discarded.

So a customer is required to enter a card number to create an account, for a
card that is never stored, never charged and never sent anywhere.

Three separate problems in that one sentence:

- **It collects card data with no purpose.** The page is on our own origin, so
  any XSS on it, or a malicious browser extension, now has a card number and
  CVV to take that had no reason to exist. Card data you never asked for is the
  only card data that cannot leak.
- **It is misleading.** A required card field reads as "you are about to be
  charged" or "this is being kept on file". Neither is true.
- **It blocks registration.** Anybody unwilling to type a card cannot finish
  signing up — a conversion bug hiding inside a security bug.

There is also a hardcoded test card, `4532015112830366`, prefilled in a demo
autofill at line 77. It is a well-known Visa test number rather than anybody's
real card, but it should go with the fields.

**`components/EnhancedCheckoutFlow.tsx` — not imported anywhere.** Same card
and CVV fields, and `handleCompleteOrder` is a two-second
`setTimeout` under the comment "Simulate payment processing"; the order it
emits carries `payment: { method }` and no card data. Dead today — and a loaded
gun, because the day somebody wires this component to a route, customers type
real card numbers into a form that pretends to charge them and does nothing.

**THE FIX IS A PRODUCT DECISION, WHICH IS WHY IT IS WRITTEN HERE AND NOT DONE.**

The security-correct answer is to stop collecting card details in our own
forms at all: delete the fields from the registration form, delete the dead
checkout component, and let Stripe collect a card when there is actually
something to charge. But if the intent was to put a card on file at signup,
the fix is the opposite shape — a Stripe SetupIntent or Checkout in setup
mode, which stores a reusable payment method without our page ever seeing the
number. Those are different features, and guessing which one was meant is how
a billing flow gets built nobody wanted.

Until it is decided, nothing is leaking: no card number from either form
reaches our servers, our logs, or the database. The exposure is the browser
page itself, for as long as the fields are on it.

### `/cart` is public, and its routes take a customer id from the path

Found 2026-11-17 by the no-authorisation scan (see
`docs/server-route-authorization.md` section 4 for the method).

`/cart` is on `PUBLIC_PREFIXES` in index.tsx:868 with the note *"guest cart,
keyed by an anonymous sessionId"*. That rationale is sound for the routes it
describes — a visitor with no account needs a cart, and a random session id is
the right key for one.

But `ecommerce-cart.tsx` also registers these, under the same public prefix:

    GET    /cart/:customerId
    POST   /cart/:customerId/items
    PUT    /cart/:customerId/items/:itemId
    DELETE /cart/:customerId/items/:itemId
    DELETE /cart/:customerId
    GET    /cart/:customerId/count
    POST   /cart/merge

So a named customer's cart can be read, added to, modified and **emptied with
no session at all**, by anybody who knows or guesses a customer id. `POST
/cart/merge` takes a guest cart id and a customer id and merges one into the
other, which is the same door from the other side.

The module has no authorisation logic of any kind — it was one of the thirteen
the scan flagged, and the only one still open after triage.

**Why it is not already fixed:** the harm is modest and the fix is not
one-line. A cart is not a payment method or an address book; the realistic
damage is nuisance — emptying somebody's basket, or adding to it — plus the
mild privacy leak of what a named customer is shopping for. Against that, the
public prefix is load-bearing for the guest flow, so the fix has to keep
anonymous session carts working while making the `:customerId` routes resolve
the caller instead of trusting the path. That means either splitting the
public and owned routes onto different prefixes, or resolving a session when
one exists and refusing a `:customerId` that is not the caller's.

Either is a deliberate change to how the store's cart is addressed, and it
should be made on purpose rather than bolted on — but the note in the public
list currently describes only half of what that prefix exposes, and anybody
reading it would conclude the carts are anonymous.

### `POST /variances/scan-fill` takes the applicant email from its body

Same scan, same day. The route is behind the auth wall and on
`AI_METERED_PREFIXES`, so spend is recorded and ceilinged, and the read and
write routes around it are now scoped to the owner or staff.

The owner, though, is whatever `applicant.email` or `body.email` the caller
sends. So a signed-in account can file a variance draft under somebody else's
email address — and, having done so, cannot read it back, because the new
guard compares the record's email against the token's. The result is a draft
belonging to a person who did not create it, sitting in their list.

Not a disclosure, and not reachable without a session. The fix is to take the
applicant email from the token for non-staff callers and leave the body field
to staff, who legitimately prepare filings on a customer's behalf — which is
the same shape as the guard already added above it, and is a small change
worth making next time this file is open.

### SMS has never worked: the sender is not registered (Bird E12014)

Found 2026-11-18 when Eric tested a text to his own phone and nothing arrived.
**This is not a code defect and no amount of work in this repository fixes
it.** It is a registration at the provider, and it blocks every text the
platform sends.

```
[Bird][SMS FAILED] 422 to +16177…
code E12014  name SenderNotRegistered
"This sender is not registered to send to the destination country.
 Registration is required before sending there."
```

The key is set, the sender is set, the request reaches Bird and is understood.
US destinations require the sending number to be registered — A2P 10DLC —
before any text is accepted. **Until that is approved every text to a US
mobile is rejected identically.**

`onCallPaging.tsx` recorded the same error on **2026-11-13** and built the
only mitigation that exists: an email fallback on emergency pages,
deliberately NOT counted as a page, so the loud `NOT PAGED` line still fires
and the escalation does not believe somebody was woken. That comment carries
its own removal condition — take it out once 10DLC is approved and the ring is
proven.

**ERIC'S ACTION, NOT A DEVELOPER'S:** register `BIRD_SMS_FROM` for the United
States in the Bird console, or move to a sender already registered. Approval
takes days.

#### What is affected, and what it does today

Surveyed every `sendTextMessage` call site. **No route claims a text was sent
when it was not** — that was the thing worth checking and it came back clean.

| Feature | Today, with SMS rejected |
|---|---|
| On-call emergency paging | email fallback, not counted as a page; `NOT PAGED` still logged |
| QR code "send by text" | refuses with the provider's error, 502 |
| Portal invites | the invite screen shows the failure as a notice |
| Invite test SMS | refuses with the provider's error |
| Notification test screen | refuses with the provider's error |
| Staff signup alerts | logged `not sent`; the email still goes |
| Market alerts, SMS consent, fulfillment, exchange claims | logged; callers get `sent: false` with a reason |

So the failure is loud where somebody is waiting on it and quiet where it runs
in the background — which is the right way round, and is why this went
unnoticed: the background cases are the ones that have been failing all along.

#### What was fixed here

`describeBirdError` now reads Bird's NESTED error shape and translates the
setup codes. It read `parsed.code` and `parsed.type` at the top level, found
neither — Bird nests under `error` — and fell through to stringifying the
whole body, so the one line worth reading arrived wrapped in eighty characters
of JSON. E12014 now reads:

> SMS not sent — the sender number is not registered to text that country yet.
> In the US this is A2P 10DLC registration: register BIRD_SMS_FROM for the
> destination country in the Bird console, and texts will start working once
> it is approved. Nothing in this app needs changing. (Bird E12014
> SenderNotRegistered)

Every caller gets that, not just the test screen. `tests/bird.test.ts` pins it
to the exact body production returned.

## RESOLVED 2026-11-19 — FIELDS OVERLAP ON A PHONE

**Third cause found, by rendering the page instead of reading the CSS.**

The live-chat bubble. `--chat-lift: 4rem` was set on bare `:root` in the
phone media block; its own comment says it exists so the bubble clears a
fixed bottom nav, and exactly one screen has one. On every other phone page
the lift did not avoid a collision, it caused one — carrying the bubble 84px
out of the corner and into the form.

Measured on /sign-up at 390x844, the page in a 390px frame so the media query
actually matched:

```
bubble (fixed, z-9998)      306,704  56x56
label "Confirm Password"     13,697  356x20   covered
input  type=password         13,725  356x52   covered
button show/hide            337,740  20x20    covered ENTIRELY
```

`elementFromPoint` at the bubble centre returns the bubble: the show/hide
toggle could not be tapped, not merely not seen.

**On reproducing it at all.** `resize_window` reports success and does
nothing — `window.innerWidth` stayed at 1410 and the phone media query stayed
false, which is the same wall the previous attempt hit. Rendering the page in
a same-origin 390px iframe works: media queries resolve against the frame, so
the mobile rules apply and the geometry is real.

Fixed by scoping the lift to `:root.has-bottom-nav`, which
`UnifiedDashboardMobile` adds while mounted and removes on unmount.
`tests/chatBubbleClearance.test.ts` holds it, and fails if another screen
grows a fixed bottom bar without declaring it.

**Why the first two fixes missed.** Both were real, both are kept, and both
were diagnosed by reading the stylesheet — where nothing is wrong. The rule
did exactly what it said, on pages it was never meant for. The note below
said reproduce it first; that is what found it.

### The original record, kept

### Reported twice, two causes fixed, still reported. NOT RESOLVED.

Eric, 2026-11-19: "please fix the overlapping in the feild boxes them selfs
within the sign ups of the junk removal pricing app" — then, after each fix,
"still overlapping on the mobile device."

**Two real causes were found and fixed.** Both were genuine and both are
verified in the built CSS:

1. `pl-*` on an input computes to 0px — Tailwind v4 emits utilities inside
   `@layer`, the `*{padding:0}` reset is unlayered, and unlayered wins without
   specificity being consulted. The icon sat at 12–32px and the text began at
   16px. 173 inputs across 109 files. Fixed by `input.pl-N` rules.
2. `space-y-*` and `mb-*` are margins, flattened by the same reset, so a label
   sat on its own field and that field on the next label. 1,323 labels, 30 of
   42 forms. Fixed by `label.mb-N` and `form.space-y-N > * + *`.

**Neither fixed what Eric is seeing.** That is the important part: two
plausible causes were confirmed by measurement, fixed, verified in the
shipped CSS — and the symptom did not move. So there is a third cause, and
the first two were almost certainly not what he was pointing at.

**What has NOT been done: nobody has reproduced it.** Every diagnosis so far
was read out of the stylesheet rather than observed. An attempt to look at
the page at 390px failed because the browser window would not resize —
`window.innerWidth` stayed at 1410 and `matchMedia("(max-width: 640px)")`
reported false, so the mobile rules never applied and the screenshot showed a
desktop layout, which looked correct.

**Do this before writing any more CSS:**

- Reproduce it at a real 390px viewport, or get a screenshot from the phone.
  Chrome device emulation via CDP, or `--window-size`, rather than the resize
  tool used here.
- Establish WHICH elements collide. "Overlapping" has at least three readings
  and they have different causes: text over the icon INSIDE a box, a label
  over the box above it, or two boxes over each other.
- Check the shared `<Input>` component as well as raw `<input>`. The mobile
  block in `globals.css` notes it "sets its own `text-base sm:text-sm`", so
  it does not go through the raw-element path, and the scans that found the
  173 and the 1,323 only looked at raw `<input>` and `<label>` tags.
- Check the junk flow specifically. Eric named "the sign ups of the junk
  removal pricing app"; the work so far assumed `pages/SignUp.tsx` because
  that is where `startTrashQuote` routes, which may simply be the wrong
  screen.

The two fixes are worth keeping regardless — 173 inputs and 1,323 labels were
genuinely rendering without the spacing their authors asked for.

## HOUSEKEEPING

### `ui/Input.tsx` and `ui/input/` both exist
The casing mismatch is fixed (the working-tree file is now `Input.tsx`, matching
git, and TS1261 is gone). But a **file** `ui/Input.tsx` and a **directory**
`ui/input/` still sit side by side, and on a case-insensitive filesystem an
import of `./ui/input` is ambiguous between them. It will cause this again.

### Typecheck baselines are debt, not health
App **306**, server **82**. Both are under their recorded baselines (316 / 87)
and both are hundreds of real errors. `ChangeOrderCameraApp.tsx` alone accounts
for roughly 25 of the app's.

### `git commit` warns every time
`error: failed to delete '.git/worktrees/deploy-head': Permission denied` on
every commit in this tree. The commit succeeds. Probably a stale worktree
registration holding a lock; `git worktree prune` when nothing is using it.

### ~~The typecheck ratchet reads a syntax error as an improvement~~ — FIXED 2026-11-17

`scripts/typecheckVerdict.mjs` now reads the error CLASS as well as the
count, and `precommit.mjs` uses it. Any `TS1xxx` fails outright regardless of
the totals, and a count falling by more than half fails as a suspected
collapse rather than being reported as an improvement to bake into the
baseline. `PRECOMMIT_ALLOW_COLLAPSE=1` is the deliberate override.

The decision moved into its own module so it could be tested against captured
output without running a compiler — 12 tests, including the 2026-11-14
scenario verbatim.

**It found a live one on its first run.** `src/app/pages/EmailLeadGen.tsx`
carried `onClick={() => setIntentFilter('hot') || setTab('leads')}` — TS1345,
a void expression tested for truthiness. It worked by accident (void is
falsy, so the second call ran) and read as a condition. Now a block. The app
baseline went 281 → 280 with it.

One honest limit, since a guard nobody understands is a guard nobody trusts:
this would NOT have caught the `/^Bearers+/i` bug that cost an afternoon on
the same day — a lost backslash is valid syntax and a valid regex.
`tests/bearerToken.test.ts` covers that one.

The original is kept below, because the measurement is the useful part.

#### Original entry

**The typecheck ratchet reads a syntax error as an improvement**
`precommit.mjs` compares the NUMBER of typecheck findings against a baseline
and passes when the number does not rise. A parse error defeats that: `tsc`
stops analysing a file it cannot parse, so the semantic errors it was holding
up simply vanish from the count.

**Measured, 2026-11-14.** A stray backtick inside a template literal in
`growth-marketing.tsx` took the server count from **82 to 3**, and `precommit`
reported `typecheck ok — server 3 (under baseline)` and **passed all five
checks**. The file did not compile. The number went the right way, so the
ratchet applauded.

Had the baseline then been lowered to 3 as the ratchet's own note invites
("1 fewer, lower the baseline"), the 82 real errors would have been locked out
of view permanently.

**The fix** is to fail on error CLASS, not only on count: any `TS1xxx` (syntax)
error should fail outright regardless of the total, because it means the rest
of the check did not happen. A sharp drop is also worth treating as suspicious
rather than celebrated — real cleanups remove errors one or two at a time.

### Smoke trusts whoever answers on its port, and drives the wrong app
`smoke.mjs` starts Vite on `SMOKE_PORT`, then health-checks
`http://localhost:<port>/smoke.html` and proceeds when it gets a 200. It never
checks that the server answering is the one IT started.

**What that looked like, 2026-11-14.** An orphaned Vite from an earlier run
held 5177. A sweep launched from a WORKTREE found the port occupied, got its
200 from the MAIN checkout's server, and drove the browser against a harness
page that was not its own. Every batch came back silent and the error said
*"Nothing reported at all from the first batch. Either the route map failed to
load, or the batch was starved"* — blaming the route map, while the real
problem was that it was looking at a different application. It cost most of an
hour and three wrong hypotheses (junctioned `node_modules`, a stale Vite dep
cache, Edge profile collision) before `Get-NetTCPConnection` named it.

**The fix** is a sibling of the report-port one already made: either fail when
the port is occupied rather than adopting the squatter, or step to a free port
the way the report listener now does. Stepping is better — it also makes
worktree and main-checkout runs able to proceed side by side, which is the
whole point of a worktree.

A cheap intermediate: stamp something identifying into the generated
`smoke.html` and have the health check confirm it comes back.

### The smoke harness uses fixed ports, so two runs collide
`SMOKE_PORT` 5177 and `SMOKE_REPORT_PORT` 9911 are defaults, and a second run
cannot bind them. That is correct behaviour and it says so clearly — but it
means a `precommit` started while any other sweep is running fails on a check
that has nothing wrong with it.

This is what the unexplained 2026-11-14 "could not read the result" was: a
concurrent run holding the port, with smoke's own explanation thrown away by
precommit's keyword filter. Both halves are fixed — the filter now prints what
smoke said — so this is no longer invisible, just still inconvenient.

**The fix, when somebody wants it:** have the harness pick a free port instead
of a fixed one, and pass it to the browser. Everything needed is already in
`smoke.mjs`; it is the default values that are hardcoded, not the mechanism.


### Supabase Auth bypasses Cloudflare entirely
`src/app/lib/supabase.ts` builds its client against
`https://<projectId>.supabase.co`, so every `/auth/v1/*` call — sign-in,
sign-up, token refresh, password reset — goes straight to Supabase and never
passes through the proxied hostname.

The API does go through it: `SUPABASE_ORIGIN` is
`api.theblackphoenixcompany.com`, confirmed in the live bundle 2026-11-14.

So a WAF on that zone protects the API and **nothing that handles
credentials**, which is the half a WAF is usually bought for. Credential
stuffing, signup abuse and token-refresh floods all land on `/auth/v1`.

**The fix:** Supabase's custom-domain add-on for the auth hostname, or route
auth through the `api-origin-proxy` Worker as well. Either way it is a
prerequisite for calling the perimeter finished — see
`docs/security/owasp-crs-runbook.md`, which says the same at the top.


### ~~`user_permissions` is read in ten places and written in none~~ — CLOSED 2026-12-15
Found 2026-11-16, while building the team screen.

> **Nine of the ten reads had already gone** — `design-links`, `identity`,
> `plans` and `time-tracking` each carry the note saying when and why, and the
> rest no longer mention the record at all. This entry was stale by about a
> month, which is the thing worth noticing: it was still being read as
> outstanding work.
>
> **What it had missed is the part that mattered.** `auth.tsx` still carried
> four admin routes gating on that record — `GET /admin/users`,
> `PATCH /admin/users/:userId/role`, `PATCH .../status` and
> `DELETE /admin/users/:userId` — and the entry's own conclusion ("not a
> security hole, the role checks do the work") did not hold for them, because
> there was no role check underneath to fall through to:
>
>     const isAdmin = roleData?.role_name === "master_admin"
>       || roleData?.role_name === "admin"
>       || roleData?.permissions?.all === true;
>
> Six production rows, all `role_name: "client"` with `permissions: {}`, so all
> four answered **403 to everybody including the owner** for as long as they
> existed. And the role route wrote the new role back into the same unread
> record, so a promotion through it would have changed what the browser was
> told and not what the server enforces. Had anything ever written
> `role_name: "admin"` there, those four would have honoured it with
> `app_metadata` saying nothing.
>
> **All four are removed**, not repaired: nothing in the application called
> them, and `POST /team/members/role` in `teamDirectory.ts` already does the
> job properly — it reads `trustedRole`, refuses an account that does not
> exist, respects deactivation and writes the bag the server reads. Repairing a
> duplicate nobody calls is how a third copy gets written.
>
> `/auth/verify` now reports `trustedRole(user)` rather than the record, so a
> promoted account is no longer told it is a customer. `permissions` is still
> answered as `{}` — truthfully — because callers destructure it.
>
> `tests/noAuthorityFromUserPermissions` holds both halves: no file may gate on
> that record, and the reported role must be the enforced one.
>
> **The product question the entry ended on is answered by default: no.** There
> are no per-feature permissions, nothing writes one, and no gate reads one. If
> they are ever wanted, the writer belongs beside `POST /team/members/role` and
> the gates have to mean something — but nothing is pretending they do now.


Ten server modules gate on a fine-grained permissions record — `content-filter-admin`,
`fulfillment`, `hot-products`, `investments-kv`, `invoice-linking`,
`promotions-engine`, `store-ai-pricing`, `store-boosters`, `tier-features` and
`design-links` — reading either `user_permissions:<userId>` in KV or a Postgres
table of the same name.

**Nothing writes either one**, except `/auth/signup`, which always writes
`"client"`. Six rows exist across the whole project and all six say that;
`auth.tsx:460` already documents this from the 2026-09-20 investigation.

So every one of those gates falls through to its role check, and the
permissions layer is decorative. It is not a security hole — the role checks
are real and do the work — but it is a whole vocabulary of access that looks
configurable and is not.

**Why the team screen did not build on it:** roles are what the server
enforces, so roles are what `TeamAccessPanel` changes. Driving a store nobody
reads for authority would have been a second mock in the place the first one
just came out of.

**The fix, when it is wanted:** decide whether per-feature permissions are
actually a product requirement. If yes, the writer belongs next to
`POST /team/members/role` in `teamDirectory.ts` and those ten gates need to
mean something. If no, delete the reads and let the role checks stand alone.
### `/design` serves a Figma site from our own origin
`vercel.json` rewrites `/design` and `/design/:path*` to
`https://author-canon-65421010.figma.site/`. That is third-party HTML served as
`theblackphoenixcompany.com`, so anything executing there is same-origin with
the app — and the Supabase session lives in `window.localStorage`
(`src/app/lib/supabase.ts:83`), readable by any same-origin script.

It is inert today, by accident rather than design. Figma's page asks for
root-relative scripts (`/_runtimes/sites-runtime.….js`); the SPA catch-all
rewrite answers those with `index.html`, and `nosniff` stops the browser
executing HTML as script — verified 2026-11-16, that path returns
`status=200 type=text/html`. Its inline scripts carry hashes the CSP does not
list, so those are blocked too.

So the page is broken, and the danger is the obvious fix. Adding a
`/_runtimes` rewrite or loosening `script-src` to make the design page work
would hand Figma's JavaScript the session token for every signed-in user.

**The fix:** delete the rewrite, or move it to a subdomain that shares no
origin with the app. Do not repair it in place.


### Daily backups do not cover Storage objects
The project is on the Pro plan, so Postgres is backed up daily with seven days
retained — that part needs nothing. But the Supabase docs are explicit:
"Database backups do not include objects you store via the Storage API."

So `project-photos` and `project-videos` are outside it. Those buckets hold the
photographs behind every trash estimate, which is the evidence a disputed
number rests on, and the blueprint and document uploads.

**The fix:** a scheduled copy of the buckets to somewhere outside the project,
or accept the exposure deliberately and write down that it was a decision.


### A link visitor's estimate keeps no photographs
`TrashEstimatePanel` uploads originals to the private `project-photos` bucket
before pricing. A visitor on a texted pricing link has only the anon key, so
that upload fails — and the panel ignores upload errors by design, so the
estimate still prices from the frames extracted in the browser and simply
keeps no evidence.

Signed-in estimates are unaffected. But the panel's own header says the clip
is kept "because a person wants to watch it and it is the evidence behind the
number", and for link-priced jobs that is now untrue.

**The fix:** let the server store the frames it was sent against the estimate
record, or give the link route a signed upload URL. Worth doing before the
link is used in anger.


### 304 standing TypeScript errors are hiding real defects — now 275, still open
`npx tsc -p tsconfig.json --noEmit` reports 304 errors (2026-11-16, after one
was fixed). Nobody can read that, so nobody does.

> **Re-measured 2026-12-19: app 275, server 82, harness 0** — the figure
> `npm run precommit` prints as its baseline, which is the same measure this
> entry used. Twenty-nine fewer than November, so the direction is right and the
> entry is still live: nobody reads 275 either. The argument below is unchanged
> and is the reason to keep going — two real defects came out of that noise and
> neither was reported by a person.

Two of the four fixes in the CSP/secrets work came out of it rather than out of
looking: the payments CSV exported a blank Type column because it read
`p.payment_type`, which is not a field on `UnifiedPayment`, and the revenue
breakdown omitted `bank_of_america` so that gateway read back `undefined`
instead of `0`. Neither was reported by a person. Both were sitting in the
noise.

**The fix:** not tidiness — a pass to find the rest. The ratio says there are
more.


### ~~A fresh browser makes the next signup an "owner" in its own UI~~ — FIXED, and this entry was stale

> **`SignUp.tsx` reads `const accountType = 'customer';`** and has done for a
> while — found on 2026-12-19 while picking this up as open work. The note
> around it is thorough: no first-user question is asked, `/auth/signup`
> hardcodes `client`, `Login.tsx` resets a locally elevated type anyway, and the
> real owner profile is set deliberately by `initializeOwnerProfile.ts`.
>
> Recorded rather than deleted because the stale entry cost something: an entry
> that quotes code which no longer exists reads as a live defect, and the next
> session to pick it up spends its first moves discovering it is already done.
> That is the second time in four days — `user_permissions` was a month stale.
> **Verify an entry against the code before acting on it, and correct it when it
> is done.**

#### The original entry, kept

`src/app/pages/SignUp.tsx` decides the account type from `localStorage`:

```js
const userProfiles = JSON.parse(localStorage.getItem('userProfiles') || '{}');
const isFirstUser = Object.keys(userProfiles).length === 0;
const accountType = isFirstUser ? 'owner' : 'customer';
```

In any fresh browser that object is empty, so the next person to register is
written as `owner` in their own stored profile.

**This is already known and already bounded**, which is why this entry is a
pointer rather than a discovery. The comment at SignUp.tsx:118 says the same
thing; the server grants every self-registration the `client` role
(`/auth/signup` hardcodes it, because it once read the role from the request
body and let anyone self-register as `master_admin`); and `Login.tsx` discards
a locally elevated `accountType` on the next sign-in. So it is not a privilege
escalation and it does not survive signing in again.

What is new is the traffic. The 5% junk pricing offer now sends visitors from
a texted link to `/signup`, on phones, in browsers with no stored profiles —
so the audience most likely to meet this is the one the funnel was built to
attract, and they meet it in the window between registering and their next
sign-in.

**The fix:** answer the first-owner question on the server by counting
accounts, rather than from what one browser remembers.


---

## Resolved 2026-11-17

Four of the five entries above are fixed; the originals are left in place
because the reasoning is the useful part.

- **`/design` serving Figma from our origin** — it is a `redirect` now, not a
  `rewrite`, so Figma's site loads on Figma's own origin. The page works
  better than it did before, which is unusual for a security fix.
- **A link visitor's estimate keeping no photographs** — the server stores the
  frames it was already sent, for any estimate that arrives with pictures and
  no `storage://` refs. Not special-cased to links; a failed upload from a
  signed-in phone on bad signal left the same hole.
- **A fresh browser making the next signup an "owner"** — signup always writes
  `customer`. The two welcome branches collapsed into one, because the branch
  existed to announce the claim.
- **Standing TypeScript errors** — 304 down to 297, and the seam is described
  below.

Still open: **daily backups do not cover Storage objects.** That one needs a
destination and a decision, not code, and is left for Eric.

### `Shift['status']` has no "cancelled" or "completed"

`MasterScheduling.tsx` moves an appointment through
`scheduled | confirmed | completed | cancelled`, but a crew shift can only be
`scheduled | pending | time-off | time-off-pending`.

So when a job is cancelled there is no honest value to write. The code used to
write `scheduled` regardless — leaving crews rostered on cancelled jobs — and
now leaves the shift untouched for `cancelled` and `completed`. That is true
rather than false, but a dispatcher is still looking at a shift for a job that
is not happening.

**The fix:** widen `Shift['status']` to carry the states a job can actually
reach, and render them. It touches the roster UI, which is why it was not done
alongside the one-line correctness fix.

### The TS2367 / TS2551 seam is exhausted — 281 left, all noise codes

Closed 2026-11-17. **Five real defects** came out of this list and not one was
reported by a person: a blank Type column in every exported payments CSV, Bank
of America missing from the revenue breakdown, six social captions containing
the word "undefined", crews left rostered on cancelled jobs, and the booking
page below — which was the worst of them.

| Code | What it means | Yield | Left |
|---|---|---|---|
| TS2367 | A comparison whose types cannot overlap | Almost always a real bug | **0** |
| TS2551 | A misspelled property, with the correct name suggested | Almost always real | **0** |
| TS2339 | Property not on type — mostly loose record shapes | Low, very noisy | ~150 |
| TS2322 | Assignment mismatch | Low, very noisy | ~108 |

The last five high-yield errors resolved as one defect, one wrong type, one
dead branch and one false positive:

- **The customer booking page was writing fabricated data into the real
  schedule** (two TS2367s in `ServiceScheduling.tsx`). Found because a
  priority badge had two unreachable branches — and the reason they were
  unreachable is that the whole contract object was a mock. It carried contract
  number `CT-20260122-0045` for every customer, the address
  `123 Main St, New York, NY 10001`, `depositPaid: true` with a DEPOSIT PAID
  badge before anyone had paid, and three invented technicians (`e1` Mike
  Johnson, 4.9 rating, 342 completed, Certified) whose ids were written as the
  appointment's `employeeId`. `handleConfirmAppointment` POSTs that object to
  `/schedule/appointments`, which stores the body whole, and `MasterScheduling`
  reads that store — so a dispatcher would have seen a real customer's real
  appointment at a New York address with a technician who does not exist. Six
  routes reach it: `/book`, `/booking`, `/services`, `/quote`,
  `/service-scheduling`. **No appointment records existed yet**, so this was
  caught before anybody acted on one. Fixed by loading the roster from
  `time-tracking/employees` and `unavailability` — the same fix
  `MasterScheduling` already carried for the identical defect on the staff
  side — requiring the service address from the customer, and showing the
  deposit as due.
- **`laborItems` was a real field the type did not declare** (TS2551 in
  `UnifiedProjectPipeline.tsx`). The suggested correction, `laborRates`, is
  hourly rate cards rather than labour lines; taking it would have put rate
  cards in the labour list. The type was wrong and the code was right.
- **An always-false stage comparison** (TS2367, same file): nothing is ever
  staged `'work-request'`, and a work request entering the pipeline is already
  mapped to `quote-draft`. Dead branch removed.
- **The placeholder credentials guard** (TS2367 in `lib/supabase.ts`) was the
  one high-yield error that was not a defect — `projectId` is a literal, so
  the compiler believes `!== 'placeholder'` cannot be false, while the guard
  exists for the checkouts where `info.tsx` is unconfigured. Compared through
  `String()` so the check survives.

**The method that made this seam pay, if a similar list ever needs working:**
start from the error CODE, not the file; then decide from production data or a
request rather than by reading — three of the cases above were settled by asking
what is actually stored, and one by asking production which header arrives.


### 30 of 51 tab rows cannot be scrolled to on a phone
Found 2026-11-17, answering *"i dont see the tab"* — Eric looking for Before &
After, which is the **fourth** of nineteen tabs in the Content Center and was
off the right edge of his phone with no way to reach it.

Fixed on that screen. **The same defect is on 29 others**, in two flavours:

- **No `overflow-x-auto` at all** (19 files). Tabs past the viewport are
  clipped and unreachable by any gesture. Worse where the parent carries
  `overflow-hidden`, as the Content Center's did.
- **`overflow-x-auto` without `shrink-0`** (11 files). The scroll never
  engages, because a flex item shrinks by default — so the row never overflows
  and the tabs squeeze into each other instead. This is the one Eric reported
  from an iPhone on 2026-11-17 as *"the tabs and words are over lapping"*, and
  `CustomerPortalView` was fixed for exactly it.

Four tabs at roughly 170px need ~680px. An iPhone gives 390. So any of these
screens with more than two tabs has sections its owner has never seen on the
device he actually uses.

The list, from `scripts` — regenerate by scanning `src/**/*.tsx` for a row that
maps a tab array, then checking the row for `overflow-x-auto` and the button
for `shrink-0`:

    no scroll:    AdvancedPhotoEditor, BrandingHub, CompanyBrandingCenter,
                  ConstructionScheduleGenerator, OwnerGiftManagement,
                  MobileOwnerPortalView, ReferralRewards, RenderingPanel,
                  EnterpriseEmailManagement, JobTrackingHub, RewardsPerksHub,
                  UserManagementHub, AdvancedCohortManagement*,
                  EmployeePortalView*, SubscriptionPlans*,
                  TerritoryBasedCohortManagement*, VendorAdvertisingManagement*,
                  AdCreator*, PortalGlobalSettings*, SupplierManagementHub*,
                  WasteDisposalTracking*, WeatherJobSiteMonitor*
                  (* already have shrink-0, so they only need the scroll)

    scroll but    AdvertiserPortalView, ServiceFormModal, WorkOrderDetail,
    no shrink-0:  FinancialReconciliation, MasterAdminDashboard,
                  PropertyManagementHub, RevenueMonetizationHub,
                  SubscriptionHub

**Why it is not fixed here:** the change is two class names per file and
mechanically identical, but it is thirty live screens and I cannot see any of
them render. A bulk edit that is right thirty times looks exactly like one
that is wrong twice. It wants doing in batches against a phone, or with the
smoke harness extended to assert the row scrolls — which would be the durable
answer and does not exist yet.

---

## `npm run precommit` smoke starves on its default batch — 2026-11-19

**What happens.** The smoke step inside `npm run precommit` reports:

```
Nothing reported at all from the first batch.
Either the route map failed to load, or the batch was starved — try
  npm run smoke -- --all --batch 5 --wait 45
```

Running exactly that always succeeds: **382 rendered, 0 did not report, 0
threw.** Seen five times on 2026-11-19 across unrelated commits — server-only
changes, a comment-only change, and a two-line page edit — so it tracks the
machine and not the diff. The message already names the right diagnosis; the
default batch size or wait is simply too tight here.

**Why it matters more than an annoyance.** It fails the whole precommit run,
and the obvious response is to assume your change broke 382 pages. It also
trains you to re-run with flags until it passes, which is the habit that gets
a real smoke failure waved through.

**Why it is not fixed here.** Changing the default batch/wait in
`scripts/precommit.mjs` would make every other machine's run slower, and I
have one machine's evidence. The durable fix is probably for the harness to
retry a starved batch itself before declaring nothing came back — it already
retries individual quiet pages, which is why `--wait 45` works, so the
mechanism exists and is just not applied to the first-batch case.

**Also worth knowing, from the same day.** A check chain ending in a pipe —
`npm run smoke | tail -3` — exits 0 whatever smoke did, because a pipeline's
status is the last element's. It is the same trap `CLAUDE.md` warns about for
`push | tail`, and it caught me here: I nearly recorded smoke as passing on an
exit code that only proved `tail` ran.

---

## The `quote:` record and the `pipeline_` record disagree (2026-11-19)

Found while tracing Q-2026-0006's PDF total. The same quote is stored twice
and the two copies are not the same quote:

    quote:qt-1794354942724        pipeline_wr-1794354679347 -> .quote
    ----------------------        ---------------------------------
    additionalCosts   absent      2 rows, $550
    additionalCostsSubtotal       550
      absent
    directCost        absent      12831.83
    laborBurdenAmount absent      2421.13
    overheadAmount    absent      0
    profitAmount      absent      320.80
    contingencyAmount absent      192.48
    totalCost         13345.11    13345.11   (agree)

So the `quote:` record carries the total but not the figures that justify it,
and $550 of permit and disposal cost exists on one copy only. The editor
reads the pipeline copy (`QuoteToContractEditor` takes `workRequest.quote`),
which is the fuller one — so the screen is right and the canonical record is
the thin one. Anything reading `quote:` directly gets a quote whose total
cannot be reconciled from its own contents.

**Why it is not fixed here:** the fix is a decision, not an edit — either the
pipeline copy stops being authoritative, or the `quote:` write stops dropping
fields. Picking one needs to know which writer is losing them, and that is a
separate trace through the save path. Eric's reported bug (the PDF printing
$10,827.13 instead of $13,345.11) is fixed and is not caused by this.

## `dead-ui-scan.mjs` — four things its buckets cannot see — 2026-11-19, a fourth added 2026-11-21

All four found by working through its output rather than by reading the
script, and all of them mean a count from it is a starting point and not a
score.

**1. Bucket A counts a deliberately disabled control as a missing handler.**
A `<button disabled title="...">` has no `onClick`, which is exactly right and
exactly what bucket A looks for. After disabling four placeholder controls in
`SubscriptionHub` and `RevenueMonetizationHub` on purpose, both files are
still listed in A — now for the honest version of the thing they were listed
for. The scan cannot distinguish "forgotten" from "switched off on purpose",
so A's count is an upper bound containing some number of correct answers — and
it goes UP as C1 is worked through: 188 → 194 across 2026-11-21's eleven, every
one of the six new entries a control that was switched off deliberately.

**2. `authz:scan` bucket A only inspects WRITES.** `GET /chat/leads` returned
every captured visitor name, email and phone to any signed-in account, and
`GET /crm/leads` returned the whole CRM. Neither appeared in bucket A, because
neither is a write. They were the two worst findings of that triage and both
came out of reading the files the scanner pointed at.

**3. `authz:scan` cannot see a check inside a named helper.** Two of its 25
leads were false positives: `/schedule/confirm` calls `staffActor` and
`/landlord/conditions-reports/:id` resolves through `reportFor`, which serves
own-or-403 with staff by exception. Both are correctly guarded.

**4. Bucket C2 counts a correct local action as a false success.** Added
2026-11-21. The three portal Export buttons now build a CSV from data the page
already holds and hand it to the browser — `downloadCsv`, no request, which is
the right implementation: the numbers were fetched when the chart was drawn and
re-fetching them to export them would be slower and could disagree with what
is on screen. C2 is "claims success without reaching the server", so all three
moved from C1 into C2 and the count rose 83 → 86 by fixing them. A file
download, a clipboard copy and a print view are all legitimate successes that
never touch the network.

**What would fix them.** (1) is a one-line exclusion — skip `<button>`
elements carrying `disabled`. (2) is a real extension: inspect reads whose
handler returns a collection, which is a different and noisier heuristic, and
worth it given what it missed. (3) wants a list of known guard helpers, which
is the same maintenance problem as the gate lists and probably better solved
by the live probe than by the static scan.

**Why not fixed here.** Each changes what the tool reports, and the numbers in
`docs/audit-2026-11/` are quoted against the current behaviour. Changing the
scanner and the documents in one pass would leave nothing to check the change
against.

---

## QR codes: the whole list is re-posted on every save — 2026-11-20

Found while fixing "make sure when i create a Qr code it stays in there and
saves". The disappearing-codes bug itself is fixed (the save now checks the
response, and the load merges instead of replacing). This is the thing left
underneath it.

**The shape.** `persistCodes(codes)` POSTs the *entire* array every time a code
is added or deleted. Each entry carries a 1024px PNG as a data URI — about
80 KB, confirmed against the live store, which held one code at 81 KB. So:

| Codes | Payload per save |
|---:|---:|
| 1 | ~80 KB |
| 10 | ~800 KB |
| 60 (`MAX_SAVED_CODES`) | **~4.8 MB** |

And it is one KV row, rewritten whole, each time.

**Why it is not urgent.** There is one code saved today, the per-code cap
(`MAX_DATA_URL_BYTES`, 256 KB) has comfortable headroom over 80 KB, and the
failure is now *loud* — a refused save says so instead of pretending.

**Why it should not be left forever.** At a few dozen codes this is a
multi-megabyte request on every add and delete, from a browser, on a route
that rewrites a single row. The first symptom will be saves that start being
refused, which the new error message will surface but not prevent.

**The durable fix** is to stop storing images in the record: keep the PNG in
Storage (there is already a private bucket and a nightly backup covering it)
and hold a path on the entry, or regenerate the image from `url` + colours on
demand, which is cheap and what the generator already does. Either makes an
entry a few hundred bytes. Also worth a per-code route — `PUT /qr-codes/:id`
and `DELETE /qr-codes/:id` — so one new code is not a full-list rewrite.

**Not done here** because it changes the stored shape and needs a migration for
the existing entry, which is a larger, deliberate change than the bug that was
reported.

---

## A `condo_manager` access row satisfies nothing on the server

Found 2026-11-21 while closing the portal gate (`portalGrants.ts`).

`propertyManagerActor` in `rental-portals.tsx` serves both the property-manager
and condo-manager routes, and it reads one key:

    portal_access:<email>:property_manager

A `condo_manager` row is never read. The metadata roles it accepts
(`MANAGER_ROLES`) include `condo_manager`, so an account whose
`app_metadata.role` says condo manager passes — but an account holding a
granted `condo_manager` **portal-access row** and nothing else does not. The
page would open and every data route behind it would answer 403.

**Who this affects today: nobody.** One account holds such a row
(`ericerb555@proton.me`), and it is the platform owner, who short-circuits
every one of these checks on the `admin` branch.

**Why it was not fixed here.** Making the actor read the `condo_manager` key
widens authorisation — the condo-manager routes read other people's buildings,
which is the reason `rentalAccess.ts` warns against making the
landlord/manager pair symmetrical. That is a deliberate authorisation change
with its own tests, not a side effect of a gate fix.

**What to do when a real condo manager is granted one.** Either grant the
`property_manager` row as well (what the live data does today), or extend
`isPropertyManager` to accept an active `condo_manager` row for the condo
routes only — not the property-manager ones — and pin both directions in
`tests/rentalAccess.test.ts`.

---

## ~~Four copies of `splitDataUri`~~ — PAID OFF 2026-12-19

> There is one now, in `dataUri.ts`, and `bid-intake`, `house-capture` and
> `trash-estimator` import it. The reason the fourth was written instead of
> replacing the three — route modules other sessions were actively editing, and
> a mechanical change across three of them being a merge conflict for no
> behavioural gain — was sound on the day and had expired a month later. The
> copies matched `data:image/...` in the pattern; the shared one matches any
> type and refuses a non-image, which is the same answer for every input a
> caller can produce. `tests/oneDataUriSplit` holds the count at one and the
> three imports in place.

## The original entry, kept — 2026-11-21

It is a six-line function that turns a `data:` URI into a media type and its
base64, and every route that reads images has its own:

    supabase/functions/server/bid-intake.tsx:73
    supabase/functions/server/house-capture.tsx:90
    supabase/functions/server/trash-estimator.tsx:184
    supabase/functions/server/dataUri.ts            <- the shared one

The fourth caller (`deck-survey.tsx`) imports the shared module rather than
adding a fifth copy, so the duplication stopped growing. The three originals
still stand.

**Why it is not fixed here:** they are three live route modules that other
sessions edit, and swapping six lines for an import in each is a merge
conflict for no behavioural gain. Worth doing in one pass when nobody else is
in those files. Check first whether the copies actually agree — if one of them
accepts something the others reject, that difference is the real finding and
the deduplication would silently change what a route accepts.


---

## Two screens whose data is hardcoded in the component (2026-11-21)

Found while closing the last of C1. Both are reachable and both now say so on
the screen, which is a caveat and not a fix.

**1. `MobileHubControlPanel` — the portal builder.** `portals` is an array in
the component: "Customer Portal / Main Company / active / 1,245 users", dated
January and March 2026. Nothing on the screen reads or writes the server.
Reached through the `mobile-hub` page, and the panel carries 20 of bucket A's
missing handlers — the most of any file.

`handleSavePortal` said "Portal configuration saved successfully!" and closed
the editor. It now says the change is not stored. Preview is disabled (there
is nothing to preview an unsaved configuration against) and so is "Notify Me
When Ready", which promised a notification with no waitlist to record it.

**What it needs:** a `portal_config:` record per portal — sections, order,
visibility, theme — plus the routes to read and write it, and the customer
portal actually reading it. Until then the builder is a layout demonstration,
and the banner says that.

**2. `CalendarScheduleView` — FIXED, but worth recording what it was.** It
held five invented events ("Team Stand-up", a site visit at 456 Elm Drive, all
dated January 2026) and is routed as `unified-calendar` AND embedded inside
Master Scheduling beside the real diary. Clicking an empty slot offered to
create an event; clicking an event offered to edit it; the delete button
filtered the local array and said "Event deleted".

Now: Master Scheduling passes its own jobs, the standalone route reads
`GET /schedule/appointments` itself, and a failed load is shown rather than
rendering as an empty week. The three write controls say where appointments
are actually changed. **Still to do:** editing an appointment from the
calendar — the server takes a status and a crew member on
`PATCH /schedule/appointments/:id`, so a time change has no route yet, and
that is the missing piece rather than the UI.

**Why the two differ.** The calendar had a real ledger one prop away. The
portal builder has no store at all, so there was nothing to point it at.

---

## The crowding check disagrees with itself between run modes (2026-11-29)

Eric: "when i am on mobile devices the buttoms in the pipeline are not easy to
use ... can we please make sure everything in the mobile version are not
crowded and or to close together. what the baest why for you to caught these
problems?"

`measure()` in `scripts/smoke-entry.tsx` now reports pairs of controls less
than 8px apart, which is the question none of the existing checks asked: bleed,
tiny fields, small targets and overlap each look at ONE control, and two
well-sized buttons two pixels apart pass all four.

It works. The full sweep reports **623 pairs across 132 of 372 pages**, and the
pattern is exactly what you would expect — `gap-1` (4px) and `gap-1.5` (6px)
button rows.

**WHAT IS NOT YET TRUSTWORTHY, AND MUST BE SETTLED BEFORE ANYBODY WORKS THE
LIST.**

1. **The 1.0px pairs look wrong.** `master-schedule` reports "Publish &
   Notify" 1px from "Search employees…". In the markup those sit in two
   separate `p-4` blocks either side of a `border-b` — about 33px apart. Same
   shape of finding on `siding-takeoff`, `unified-calendar` and the four
   dashboards.

2. **The same page measures differently alone.** Run in the stacked batch of
   fifteen, `master-schedule` reports 29 crowded pairs and 29 small targets.
   Run with `--only master-schedule --batch 1`, it reports ZERO of both — and
   zero controls under 40px, which a page with that many buttons cannot
   honestly have. So one of the two runs is not rendering the page it claims
   to be.

3. **The pipeline — the page that prompted all this — measures clean in both
   modes.** It reports no crowding, no small targets, nothing. Its toolbar is
   data-driven, so in a harness with no pipeline items the controls Eric is
   complaining about never exist. The crowding there was found by reading the
   source (`gap-1` on the source filter and the sort switch) and fixed there.

**Why that matters more than the count.** A sweep that renders pages empty can
only check the chrome. Every screen in this app whose controls appear once
there is data — the pipeline, the schedule, the invoice list — is invisible to
it, and those are the screens with the dense rows.

**What would settle it:** mount one page per document for the mobile sweep
(the covered-check comment already says fixed-position overlap needs this, so
it is the same fix twice), and seed the harness with a handful of fixture rows
so data-driven screens render their real toolbars. Until then the crowding
numbers are a lead, not an inventory, and the 44px floor still needs a real
device because it sits behind `@media (pointer: coarse)`.

---

## The fixture layer gets some screens to render and not others (2026-11-29)

Step two of the mobile plan: the audit found 119 of 383 pages rendering fewer
than four controls, so a third of the app was being measured as an empty shell
and scored as a pass.

`scripts/smokeFixtures.ts` now answers every GET with one envelope carrying
every collection key the app reads, and patches `supabase.auth.getSession` on
the shared client so a loader does not return at its first line. Under
`--mobile` only: the commit-time smoke test asks "does this page throw", and a
page that throws while handling a real fetch failure SHOULD throw there.

**It works where the screen cooperates.** `master-schedule` went from 0
controls to 42, and the crowding check immediately found 8 real pairs on it
that nothing could have seen before.

**Three screens still render nothing**, and they are the ones Eric asked
about: `unified-project-pipeline`, `invoices`, `work-request-hub`. All three
report `status: ok` and zero controls, so they are mounting and then drawing
either a spinner or an empty state. The pipeline's spinner had a real cause
and that is fixed (see below); the other two have not been traced.

**What it would take.** Per-screen work rather than a cleverer generic
envelope: each of these reads a specific shape, and the fixture has to match
it or the screen treats the answer as nothing. The honest version is a small
fixture per data-driven page, declared beside the page's own loader so the two
cannot drift.

**Until then, read the control count before the defect counts.** A page
reporting zero of everything is a page the harness never saw. That line is now
printed first in the report for exactly this reason.

### The real bug it turned up

`UnifiedProjectPipeline`'s loader ended with `setIsLoading(false)` on the happy
path and had no `finally`. Anything that threw between the fetch and the last
line — a mapper meeting an unexpected record, a parse, a merge — left the
spinner up permanently, with no error shown and no retry. "The pipeline never
loads" is one exception away at any time. Now in a `finally`, with the error
logged: an empty board with its filters and its refresh button is more use than
a spinner over data that had already arrived.
---

## `prune_security_audit_log` ships without a pinned `search_path` (2026-11-19)

`tests/migrationSearchPath.test.ts` fails on `main`:

    20261119220000_log_retention_policy_and_nightly_prune.sql:
      public.prune_security_audit_log

The suite is otherwise green — 4138 of 4139. The test states the remedy:
add `set search_path = ''` to the declaration if every object reference in
the body is schema-qualified, `= public` if not.

**Why it is not fixed here:** the migration landed today and is not mine; the
session that wrote it may still have it open, and editing another session's
in-flight migration is how two people write the same file. It is a security
pin on a function that runs nightly, so it should not sit long.

---

## The portals we OWE money to have no payment view (2026-11-30)

Eric asked to "update all poratls to track payments and upcomming payments as
well". Four of them now do: property manager, landlord, condo manager and
condo association share `MyPaymentsPanel` with the customer portal, reading
`GET /me/payments` — the same tested `paymentProgress` module the pipeline
uses, so no two screens can disagree about whether a job is paid up.

**Three portals were deliberately left out, and this is the record of why.**

A vendor, a subcontractor and an employee are the other direction: we owe
THEM. That panel asks "what have you paid us", so dropping it onto their
screens would render an empty box to somebody waiting to be paid — which is
worse than nothing, because an empty answer reads as an answer.

What each would actually need, and the source it would come from:

| Portal | "Payments" means | Source |
|---|---|---|
| Vendor | what we owe on purchase orders, and what has been settled | `purchase_order:*` |
| Subcontractor | awarded bids, work completed, payouts made | bids + work requests |
| Employee | hours worked, pay rate vs bill rate, tips owed | timesheets, `tip:*` |
| Investor | distributions paid and scheduled | investment records |
| Advertiser | what they pay US for placements | advertising records |
| Territory | territory fees | territory records |

None of those payout ledgers exists as a settled record today, which is the
honest reason this is not a UI job. Building any of them means deciding what
an outstanding payout IS — a purchase order received but unpaid is not the
same as one approved for payment — and that is a decision for Eric, not a
default for me to pick.

The advertiser and territory halves are the easier two, because money flows
the same direction as a customer's and the existing panel's shape would fit
once there are records to read.
## THE JUNK ESTIMATOR, AUDITED FROM OUTSIDE 2026-11-29

Eric asked whether somebody using the junk removal estimator can reach app,
customer or financial data. Probed live with the publishable key the estimator
page hands every visitor, through api.theblackphoenixcompany.com and the
Supabase origin both. Nothing in the data store opened: the kv tables answer
42501 permission denied, every RLS table answers an empty list, the job-media
buckets are private with no anon SELECT policy, and 11 of the 13 estimator
routes answer "Sign in required." The two that do not are /read and
/confirm-anonymous, matched by exact path rather than prefix. /quotes and
/customers refuse the key too.

Two things it did turn up, neither of them a way in.

### The rate card is disclosed by the estimate itself, and GET /rates says it is not

`GET /trash-estimator/rates` is staff only, and the comment on it is explicit:
"These are costs, margins and the minimum this company will turn a truck out
for: competitors' homework, not something a signed-in customer gets to read
off an endpoint."

But `estimate.lines`, which the panel renders to anyone who prices one job
with no account, carries `unitCost` per line straight off the same card:
labour at $40/hr (`kind: "labour"`, `"demolition"`), disposal per ton by
material (`kind: "disposal"`), $85 a trip (`kind: "trip"`) and the $125
minimum (`kind: "minimum"`). `estimateBasis` adds the per-cubic-yard figure
worked from labour and tip fees, and `evidence.rates` carries the whole card
in the /read response - that last one for no reason at all, since no screen
reads it.

So the itemised estimate is the leak, not the endpoint, and it is deliberate:
an itemised junk price is what makes a re-price on the day fair rather than a
surprise. **This is Eric's call, which is why it is listed and not fixed.**
Three options, cheapest first: drop `evidence` from the /read response and
leave the rest (one line, removes the card from the wire but not the figures);
collapse the lines to labels without unit costs for callers with no account;
or accept it and strike the "competitors' homework" claim from /rates, because
while the lines ship those numbers the staff-only gate is protecting nothing.

### /confirm-anonymous hands a stranger a record on the already-asked branch

`trash-estimator.tsx`, the `record.confirmationRequestedAt` early return. It
answers `{ estimate: record }` for any anonymous estimate whose id the caller
knows, and `anonContact` on that record is somebody's name, phone and email.
It also returns before the per-IP day limit is counted, so probing ids there
is not metered.

Not reachable in practice: ids are `est_<ms>_<6 base36>`, two billion per
millisecond, and a wrong guess answers 404 with the same words as a foreign
one. **Why it is not fixed:** the honest fix is to stop returning the record,
and the panel does `setEstimate(data.estimate)` on that response, so it needs
the client changed in the same pass to keep a double-click working. Worth
doing when somebody is next in that file; metering the branch is a one-liner
and could go first.

### The estimator decides staff by hand, and admits `management`

Three routes on `trash-estimator.tsx` carry their own role list inline:
`["owner", "admin", "master_admin", "management"].includes(trustedRole(...))`
in GET /estimates and /estimates/:id/schedule, and `isStaffActor` for the
rates and the links. A junk estimate is customer data - a name, a phone
number, a price and photographs of somebody's house - so under Eric's rule of
2026-11-29 ("no customer data should ever be searchable or have access by
anyone other than owners and admins") `management` is one role too many, and a
hand-written list is the copy that drifts when the tiers change.

**Why it is not fixed here:** another session is building `ADMIN_ROLE_SET` /
`isTrustedAdmin` in `trustedRole.ts` as this was written, and that work has not
landed on main yet. Changing these four call sites from a different tree would
be two sessions editing one decision. It wants doing in the same pass that adds
the tier, and `npm run authz:roles` should catch it if it is missed.

---

## ~~ONE TEST CANNOT PASS ON A WINDOWS CHECKOUT~~ — FIXED, verified 2026-12-19

> `tests/cardFeeAgrees.test.ts` now reads the source through
> `.split('\r\n').join('\n')`, so the literal-newline searches inside it match
> on a CRLF checkout. All ten of its assertions pass on this Windows machine,
> and the whole suite is green at 5,889.
>
> The entry's wider warning still stands and is worth keeping: a test that
> locates code by a literal `\n` will fail the same way the moment somebody
> writes a new one. The normalising read is the pattern to copy — most of the
> suite now does it.

## The original entry, kept — found 2026-11-29

`tests/cardFeeAgrees.test.ts`, *"the deposit acceptance records the job total,
never the charged total"*. It locates a function body by searching the source
for a literal `\n  return out;\n}`. This repo is checked out with
`core.autocrlf=true`, so every line in the working tree ends `\r\n` and that
search returns -1; the slice becomes the whole rest of the file and the
`length < 6000` guard fails. Nothing to do with what the test is about: the
contract total is correct, and the same assertion passes against the blob git
stores, which is LF (checked both ways on 2026-11-29).

So `npm test` reports 4647/4648 on this machine and green on anything with LF
checkouts. One failure that is always there is one nobody reads, which is the
failure mode this list exists for.

**The fix:** match with a regex instead of a literal, `/\r?\n  return out;\r?\n}/`
and `.search()` in place of `.indexOf()`. There are sibling assertions in that
file and in others that locate code by literal newlines and will have the same
problem the moment they are reached.

**Why it is not fixed here:** that file was committed 77 minutes before this
was written, by the session still working in it. Editing another session’s
live test file to fix a failure that only shows on Windows is how two sessions
end up with the same assertion written two ways. It wants doing by whoever is
next in `cardFeeAgrees.test.ts`, or in a sweep of all the literal-newline
source searches at once.

---

## Regenerate replaces the total but keeps the margin percentages (2026-11-30)

Found while fixing the margin panel's self-arming save, after Eric: "once i set
a quotes profit and discounts it should save and stay unless i edit it."

`handleRegenerateFromBrief` persists:

    materials, labor, processSteps, totalCost, aiSummary, aiAssumptions,
    aiRegionalNote

It does NOT touch `overheadPercent`, `profitPercent` or `contingencyPercent`,
which is right as far as it goes — the rates Eric set survive. But `totalCost`
is replaced with whatever the regeneration priced, and that figure was not
necessarily built from those rates. So the quote can end up stating 15% profit
while carrying a total that does not contain it, which is the same class of
mismatch as the stale `total` field: two numbers on one record disagreeing
about the price.

**Why not fixed here.** Two reasonable answers and they are Eric's to pick:
either the regeneration prices with the quote's stored rates (so the total and
the percentages keep agreeing), or it reports that the rates no longer match
and offers to re-apply them. The first is quieter; the second is honest about a
quote that was deliberately priced by hand.

It needs a deliberate click on a labelled button inside a collapsed panel
("Replaces the priced lines"), so it is nothing like the accidental-click
hazard that was fixed — nobody reaches it by brushing past.

---

## The privacy policy and terms name mailboxes nobody has verified (2026-11-30)

Found while building the data-deletion page for the Facebook app review.

    PrivacyPolicy.tsx    privacy@blackphoenixbuilds.com
    TermsOfService.tsx   legal@blackphoenixbuilds.com
    DataDeletion.tsx     blackphoenixbuilds@proton.me   ← Eric confirmed this one

This app sends as `team@send.theblackphoenixcompany.com` and replies to
`blackphoenixbuilds@proton.me`. The other domain — `blackphoenixbuilds.com` —
appears nowhere in the mail configuration, so whether those two mailboxes exist
is unknown.

It matters because both pages invite people to use them: the privacy policy
says "to exercise any right, contact us using the details below", which is the
GDPR/CCPA route, and the terms are the address for a legal notice. An address
that bounces turns a stated right into silence.

**Why not fixed here.** Eric asked for the deletion email specifically, and
changing the address a privacy policy declares itself reachable at is his
decision — it may be a real mailbox, a forwarder he intends to set up, or one
he wants kept separate from his personal inbox. Three honest options: point
both at the proton address, set up forwarding for the two
`blackphoenixbuilds.com` names, or leave them and accept they are decorative.

Takes one line each in the two files once he says which.

---

## THE STRIPE WEBHOOK HAS NOT DELIVERED SINCE 2026-11-30 00:56Z

Found 2026-11-30 22:05Z, because Eric said *"i just recieved a deposit and i
dont see any alert in unified dash or do i see it in the quote editor"* and then
*"also the customer cant see it in his portal why?"*.

A **$17,000 deposit** ($17,493.30 with the card fee) on
`qt-wr_1795195448482_1wag8`, paid by link on a `cs_live_` session, sat at
`pending_confirmation` with no `paidAt`. All three symptoms were one cause: the
alert, the editor’s paid state and the customer’s view are all written at
settlement, and settlement never ran.

**Recovered** by calling `/payments/complete-quote` with the payment id and the
stored session id. That route asks Stripe itself, so it only records what Stripe
confirms. It came back `status: paid, amount: 17000, cardFee: 493.3`, wrote the
draw as paid on BOTH copies of the quote (`quote:` and `pipeline_`), and raised
the alert. Nothing was invented.

### What the evidence says, and what it does not

The `stripe_event:` store holds **two rows, ever**: a test on 2026-11-15 and one
live `checkout.session.completed` on 2026-11-30T00:56:15Z. Nothing has been
claimed since — including Denise’s $5 payment at 15:06Z the same day, which
settled only because her browser came back to the confirm page.

Checked on our side, all healthy:

- the function boots — an unsigned POST to the bare URL answers `404 Not found`,
  which is the path-secret gate doing its job, not a crash
- `STRIPE_WEBHOOK_PATH_SECRET` and `STRIPE_WEBHOOK_IP_ALLOWLIST` both landed
  2026-11-15, two weeks before the last successful delivery, so neither is new
- the cached Stripe IP list was fetched 2026-11-30T00:56:14Z, 15 addresses, still
  inside its 24h window
- `STRIPE_WEBHOOK_SECRET_SERVICES` and `_STORE` are both configured

So the break is at the Stripe end or in the endpoint registration — a disabled
endpoint, a changed URL, or Stripe having auto-disabled it after failures.
**Only the Stripe dashboard can say which**, and nobody has looked yet:
Developers → Webhooks → the services endpoint → recent deliveries. A 404 there
means the registered path no longer matches the secret; a 400 means signature; a
disabled endpoint means Stripe gave up.

### The gap underneath it, which is the part worth fixing

Three things can record a payment and **none of them runs on a clock**:

| | Why it missed |
|---|---|
| the webhook | not delivering since 00:56Z |
| the browser return leg | needs the customer to come back and stay |
| `/payments/reconcile-pending` and the unconfirmed banner | admin-only, and only when somebody opens the dashboard |

The banner (`c07ce7a45`) was committed earlier on 2026-11-30 and only reached
production in the 22:00Z deploy, so it was not there to catch this one. It will
catch the next — but only when Eric happens to look.

**The fix:** a cron tick that reconciles. `/payments/reconcile-pending` cannot be
the target as it stands — it is `financialActor` + admin, and pg_cron posts with
the anon key, so it would get 401. It wants a secret-gated sibling on the shape
`/storage-backup/run` already uses (listed in the public allowlist, gated on a
shared secret, refusing when the secret is unset), and a `cron.schedule` entry
beside the ten already live. `PAYMENT_CONFIRMATION_SECRET` exists for exactly
this kind of server-to-server call.

**Why it is not fixed here:** it is a new production cron job and a new public
route on the money path, and Eric was mid-incident. It should be done deliberately
rather than at the end of a diagnosis — and the webhook should be fixed first, so
the sweep is a safety net rather than the primary mechanism.

### DONE — verified running, 2026-12-02

Built by another session on Eric's "build the tick", and measured here rather
than taken on trust:

- `cron.job` holds `payments-reconcile-tick`, `*/5 * * * *`, active.
- `cron.job_run_details` for it: **36 runs in the last three hours, all
  succeeded** — which is exactly every five minutes with none missed.
- But pg_cron reports success merely for QUEUEING an async `net.http_post`,
  which is the trap recorded against the storage backup above. So the
  responses were checked too: `net._http_response` holds **249 replies in
  three hours and every one is 200**, no failures at all.
- One body reads `{"success":true,"verdict":"alive","minutesSince":6.96}` —
  so the webhook that had been dead for 21 hours is delivering again.

The route is `/payments/cron-reconcile`, gated on `X-Payments-Cron-Secret`
against `private_cron_config` and on the public allowlist, which is the shape
this entry asked for.

LEFT AS-IS deliberately: `/payments/reconcile-pending` is still
admin-only and still the right thing for a person pressing a button. The tick
is the safety net, not its replacement.

**Do not build this again.** The entry above is kept because the reasoning is
worth reading, not because the work is outstanding.


---

## ~~The acceptance stamp does not reach the copy the editor reads~~ — FIXED 2026-12-02, verified 2026-12-19

> **`482d289d5`, "Both ways of accepting a quote now write both copies of it".**
> `acceptanceMirror.ts` holds the rule — which fields are the stamp, and that a
> real `agreedTotal` is never lowered to zero or absent — and `index.tsx` calls
> `withAcceptanceStamp` on both acceptance paths, the signing one and the
> deposit one. `quoteMerge.ts` calls it again from the newer-wins resolution, so
> a later editor save cannot drop it either.
>
> The general fix this entry asked for is therefore done, and
> `tests/acceptanceMirror` holds it. **Michael's record was not touched, per his
> instruction of 2026-12-01 — that half stays as it was and is not work.**
>
> Found stale on 2026-12-19, seventeen days after the fix, while being picked up
> as open work.

## The original entry, kept — 2026-11-30

Found 2026-11-30 while fixing the discount base (`9b6c0d85a`). Measured on
Michael Saverse's Q-2026-0007, both copies read out of `kv_store_57095a78`:

| | `quote:qt-wr_1795195448482_1wag8` | `pipeline_wr_1795195448482_1wag8.quote` |
|---|---|---|
| `totalCost` | 53,545.47 | 53,545.47 |
| `agreedTotal` | **51,269.18** | **0** |
| `agreedDiscount` | the 10% Family grant, `labourShown` 22,762.91 | **null** |
| draws sum to | **53,545.47** | **52,031.47** |

Three separate problems in one row of data.

**1. The stamp is on one copy only.** Signing writes `agreedTotal` and
`agreedDiscount` to `quote:<id>`, and the editor reads
`pipeline_<wr>.quote`, where both are absent. So the editor cannot see what
the customer agreed to and re-resolves the discount from the live grant
instead — which is the thing the comment on `contractTotalOf` says must not
happen: "a grant that expires next month must not change the price of a job
somebody already agreed to."

It does not currently misprice, because `contractTotalOf` tests `> 0` and
falls through a zero `agreedTotal` to `totalCost`, and the grant is still
live at the same 10%. Both of those are luck. Let the grant lapse, or change
its percentage, and his signed price moves.

**2. Neither stored schedule foots to the agreed total.** 53,545.47 on one copy
bills the discount straight back; 52,031.47 on the other bills back the markup
on it, 762.29. The agreed figure is 51,269.18. The arithmetic that builds a
schedule is now right — rebuilding it in the editor produces 51,269.18 to the
penny — but **his live record still holds the old draws**, and $17,000 of them
is already PAID, so this is money and not a display bug.

**3. `agreedTotal: 0` rather than absent.** "Absent is not zero" in the other
direction: a real stamped zero and an unstamped field are indistinguishable
here, and only the `> 0` test keeps it harmless.

**What it needs**

- The sign route to write the acceptance stamp to BOTH copies, the way the
  editor's own saves do. One write, in the one place a quote is accepted.
- Michael's record squared up — rebuild the schedule so the three unpaid draws
  carry 34,269.18 against the 17,000 already paid.

**Why it is not fixed here:** the first is a change to the acceptance path,
which is the most consequential route in the app and wants its own tests; the
second is a write to a customer's live payment schedule on a job with money
already on it, which is Eric's call to make and not mine.

**ERIC'S CALL, 2026-12-01: leave his quote alone.** "leave the quote it doesnt
need help we have an approved quote with deposit." So DO NOT rebuild Michael's
schedule and DO NOT write to his record. The job is approved, the deposit is
paid, and the arrangement he has with his customer is not a defect to be
corrected by whoever reads this file next.

What stays worth doing is the general fix only — the acceptance path writing
its stamp to both copies, so the NEXT quote does not land in this shape. That
is a change to code, with tests, on a quote nobody has signed yet. It is not
licence to touch this one.


---

## ~~No text this platform sends is recorded anywhere~~ — FIXED 2026-12-15

> **There is an `sms_log:` now.** `sendTextMessage` writes a row for every
> outcome — `sent` with Bird's message id, `failed` with the error, and
> `blocked` with the consent reason, which is the row that answers a complaint.
> A write that cannot happen is swallowed into the edge log rather than failing
> the send: on a platform whose emergency paging is SMS, nobody should be told
> a page failed because a log row did not save.
>
> Read it at **GET /sms/log**, administrator-only — each row carries a
> customer's number and what we said to them — with `?phone=` for one person's
> history and `?limit=`. The shape is `smsLog.ts`, pure and tested; the write
> is the glue in `sendSms.ts`, held by `tests/smsLog`.
>
> The two things this was wanted for both work now: "did Michael get the text
> about his draw?" is a query, and on the day A2P 10DLC clears, the first
> `sent` row with a Bird id in it is the proof that sends started working.
>
> **Still true, and still parked:** the sender registration is the blocker, so
> every row written today will say `failed` with E12014 until it clears. The
> Bird template note below stands unchanged.

## The original entry, kept — found 2026-12-01

Found 2026-12-01, looking at the SMS layer after Eric sent Bird's templated
OTP snippet. He parked the template itself — "wait for the 10dlc i guess" —
and that is the right call: the sender registration is the blocker, and a
template does not move it. But the parking exposed something else.

**There is no `sms_log`.** Email has one — `email_log:`, and the standing
rule is to read it before trusting a "sent". SMS has nothing. A send either
returns `{ ok: true, id }` to whatever called it, or writes one
`console.log` line that ages out of the edge logs. So:

- Nothing can answer "did Michael get the text about his draw?"
- When A2P 10DLC is approved, nothing will show that sends STARTED working.
  The only way to find out is to make one happen and watch a phone.
- `/sms/status` is gated on `SMS_TEST_SECRET`, so the config cannot be
  checked by anybody who does not hold that secret — which during a cutover
  is the point, and afterwards is a blind spot.

**What it needs:** `sendTextMessage` is already the single door every text
leaves through (`sendSms.ts` exists for exactly that reason), so one write
there covers every caller — the recipient, the category, Bird's message id,
and the error when there is one. Same shape as `email_log:`. The consent
refusals want recording too: "we did not text them because they asked us not
to" is the line that answers a complaint.

**The Bird template, when 10DLC clears:** `sendBirdSms` posts
`{ to, from, text, category }`. A template send is the same fetch with
`template: { slug, parameters }` in place of `text` — no SDK. `bird.ts`
is dependency-free on purpose; that is why it is unit-testable and why it
survives the flat server build. The one caller with a code to put in a
template is `exchangeClaimRoutes.tsx:147`, the six-digit code proving
somebody controls the phone number on a business listing, already routed as
`category: 'authentication'`.

**Why it is not fixed here:** Eric parked the SMS work, and a log is a new
write on every send path. It should go in when somebody is actually watching
texts — which is the day the registration is approved.

## Production's `service_role` grants are not in the migrations

Found 2026-12-02, doing what §12 of CLAUDE.md asks for — testing a backend
change somewhere other than production first.

**What happens:** create a Supabase branch, deploy `make-server-3eae23a6` to
it, and every route that touches the store answers as though the store were
empty. `/public/service-area` returns `origin: null` with a company row
sitting in the table. `POST /trash-estimator/confirm-anonymous` answers
`{"success":false,"error":"No such estimate."}` with the estimate right there.
Nothing is logged, because `kv.get(...).catch(() => null)` turns a refused
read into "no such record" — a 404 that reads like missing data rather than a
broken client.

**The actual cause**, measured rather than guessed at. On the branch:

    service_role  REFERENCES,TRIGGER,TRUNCATE          <- no DML

On production, the same query:

    service_role  DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE

And the default privileges for tables created by `postgres` in `public`:

    production  {postgres=arwdDxtm/postgres, service_role=arwdDxtm/postgres}
    branch      {postgres=arwdDxtm/postgres, anon=Dxtm/postgres,
                 authenticated=Dxtm/postgres, service_role=Dxtm/postgres}

Production is the correct one. `20261110236000_revoke_anon_grants_on_service_only_tables.sql`
says in its own comments that *"`service_role` is untouched"*, and on
production that is true — but only because something granted `service_role`
its DML and set that default ACL **outside** `supabase/migrations`. Replay the
migrations onto an empty database and the revoke lands on a different
baseline: `service_role` comes out with no DML at all, and so does every table
a future migration creates.

Granting it back on the branch — `grant all on table public.kv_store_57095a78
to service_role` — was the only thing needed. `/public/service-area` then
returned the Salem origin and the confirm route returned 200. Nothing else was
wrong; the supabase-js version is a red herring (checked: the role arrives as
`service_role` on both 2.39.7 and 2.120.0, so the key format is fine).

**What it needs:** a migration that states the intent the database already
holds —

    alter default privileges in schema public grant all on tables to service_role;
    grant all on all tables in schema public to service_role;

That is a no-op on production, which already has exactly this (verified above,
so it can be applied without changing a single effective privilege there), and
it repairs any branch built from the migrations. Worth doing before the next
backend change needs a tested path, and worth doing anyway: right now the
schema in `supabase/migrations` is not the schema that is running.

**Needs Eric's go-ahead even so.** It is a permissions migration against the
live database. It writes no customer data and changes no effective privilege
on production, but it is not the kind of thing to apply unasked — and the way
to prove the claim first is a branch, which is where it was measured.

**And a second limitation, found 2026-12-02 trying to use a branch again.**
Even with the grants fixed, a preview branch cannot AUTHENTICATE anybody
through this server, so every admin route is unreachable. A freshly minted
access token for a branch user with `app_metadata.role = owner` was refused:

    [authgate] BLOCK POST /make-server-3eae23a6/owner-provisioning/invites tier=user signedIn=false

The token was valid — it was issued by that branch seconds earlier, and the
legacy service-role key created the user fine. What the server resolves it
with is the INJECTED `sb_secret_...` key, and `intakeActor` came back empty.
So a branch can exercise public routes and the store, and stops at anything
behind the auth gate. Worth establishing properly rather than assumed: the
last guess about this key format was wrong.

## `ad-studio` hangs the smoke run, intermittently

Noticed 2026-12-02 while running `npm run precommit` three times over the same
afternoon. Two runs out of three ended:

    [FAIL] smoke    389 rendered, 1 did not report, 0 threw

and `node_modules/.smoke/last-run.json` named it:

    { "name": "ad-studio", "status": "hung", "error": "never reported, even alone" }

The third run was a clean 390. So it is not a page that cannot render — it is
one that sometimes never finishes, and the harness's own retry-alone does not
settle it. `ad-studio` maps to `EnterpriseContentCenter` (`routes.tsx:788`).

**Why it matters more than a flake normally would:** it fails the one gate
everybody is told to run before committing, so the next person either waits
out a re-run or learns to commit through a red check. The second habit is the
expensive one.

**Not investigated here.** It is unrelated to the change that found it (a
comment move and a markdown file), and chasing a hang in a page nobody asked
about was not the task. Starting point for whoever picks it up: whatever the
page does on mount that can wait forever — a fetch with no timeout, or an
effect that never settles — since "never reported" means the harness got no
result rather than an error.


---

## The HR roster is a whole-array write, and it overwrote a change mid-flight

Found 2026-12-02, while setting Codey Parsons's rates on Eric's instruction
("add him to the roster 1099" / "put him at 30 an hour" / "bill out 65").

`HREmployeeHub` holds the roster in React state and saves it like this:

    useEffect(() => { saveDual('hr_employees', employees); }, [employees]);

Every change writes **the entire array**, last-wins, to
`hr_employees_<signed-in user id>`. Two consequences, and the second is not
hypothetical.

**1. The key is per OWNER, not per employee.** `saveDual` builds
`<key>_<uuid>` from the session's user id, so
`hr_employees_1a9f3ae4-…` is Eric's whole roster — that uuid is his account,
which happens also to be the id of his own employee row because it was seeded
from his account. Writing a new `hr_employees_<codey id>` key would have
created Codey's own private roster, invisible to Eric. Anything adding a person
has to append to the owner's array.

**2. It overwrote a write that had already landed.** A row for Codey was
appended with `workerType: 'w9'`, `payRate: 30`, `billRate: 65`,
`startDate: '2026-11-30'`. Read back a minute later, the roster held a
different Codey: `w2`, `payRate: 0`, `billRate: 0`,
`startDate: '2026-12-02'` — the shape the page's own mapping produces
(`HREmployeeHub.tsx:245` defaults `workerType` to `'w2'` for anything that
is not exactly `'w9'`). The page had rebuilt the array from its own source and
saved the lot over the top. Re-applied, and it is correct now.

So a pay rate set anywhere other than that page can be silently reverted by
somebody simply having the page open. The same is true of two people editing
the roster at once: the second save wins entirely, and the first person's edit
is gone with no conflict and no message.

**Related and already avoided:** `POST /job-financials/kv` has exactly this
shape for job costs, which is why receipts got an append-only route of their
own (`jobReceipts.tsx`) rather than reusing it.

**What it needs:** the roster saved per-person rather than per-array — an
append/patch route keyed on the employee, the way receipts now work — or at
minimum a version check so a stale array is refused instead of applied.

**Also worth knowing:** `workerType` is spelled `'w2' | 'w9'`, NOT
`'1099'`. Line 245 coerces anything that is not `'w9'` back to `'w2'`, so
writing the literal "1099" silently files a contractor as a W-2 employee.

**Why it was not fixed when found:** it is a rewrite of how an existing screen
persists, on live employee records, and Eric had asked for one person's rates
rather than a refactor.

### PARTLY FIXED — 2026-12-02, the deleting half

`/kv/set` now MERGES a roster write instead of replacing it
(`rosterMerge.ts`, 14 tests). Any row the incoming array has never heard of
survives; a real edit still wins.

That removes the failure that actually happened — a browser loaded before Codey
existed, sent an array without him, and took him and both his rates with it —
and turns it into the tolerable one: two people edit the same row and the later
save wins.

Done at the route rather than in the screen because the honest fix means
restructuring a live screen's data flow on live employee records, to remove a
hazard that can be removed where the write lands. Only roster keys are
affected; `/kv/set` serves 113 keys and every other one behaves exactly as it
did.

Also handled: an EMPTY incoming array is no longer a delete-all. React state
initialises to `[]` and the save effect fires on mount, so a screen whose load
failed would previously have wiped the roster on its first save.

**Still outstanding, and still the right end state:** per-person writes, so two
people editing the same row cannot silently lose one of the edits. The merge
makes that a lost field rather than a lost colleague, which is the difference
between a nuisance and a payroll error.

**And the same shape exists elsewhere.** `saveDual` posts whole arrays for
every key it owns — `hr_payroll` is right beside the roster and has had no
equivalent protection. Worth auditing which of those keys are lists that more
than one person edits.
## Invite emails are sent through a path that records nothing — STEPS 2 AND 3 DONE, STEP 1 IS ERIC'S

> **Step 2 was done on 2026-12-02** and this entry never said so. The invite
> path reads Resend's response on the success path and calls
> `recordProviderSend`, so invites land in the log the webhook scans — two
> `portal_invite` rows are in production now. Found on 2026-12-19 while picking
> this up as open work, which is the fifth stale entry this month.
>
> **Step 3 is done — 2026-12-19.** The Email Center had the IDENTICAL bug and
> was not fixed alongside the invite: it read the provider's body only when the
> send failed, so every `email_log:` row carried no message id and
> `recordMatches` keys on exactly that. A delivery event for one of those sends
> was answered "no matching send" and dropped, which from outside looks like the
> webhook not working. It now keeps the body on both paths, the webhook scans
> `email_log:` as well as `staff_notification_log:`, and the update goes back to
> the key it came from — those keys are `{sentAt}_{id}`, so rebuilding one from
> the row id would have written a second row and left the original saying
> `sent`. A bounce reads the recipient from either shape.
> `tests/emailCenterIsMatchable` holds all of it.
>
> **STEP 1 IS STILL OUTSTANDING AND IT IS NOT CODE.** The endpoint
> `https://plzsvzwwcdopnawtiwzm.supabase.co/functions/v1/resend-webhooks` is
> not registered in the Resend dashboard. Re-measured 2026-12-19: **79
> notification rows, zero with a `delivery` block.** Until Eric registers it,
> every send on both paths still records only "Resend's API answered 2xx" —
> which, as the webhook handler's own comment says, "looks identical to one that
> bounced". Both logs are now ready for the day it is registered, rather than
> one.

## The original entry, kept — found 2026-12-02

Found 2026-12-02, chasing why Joshua Parson could not sign in. He was invited
three times — 30 Nov, and twice on 2 Dec — and `invite_token:` shows all three
tokens still unused. Nothing anywhere said whether a single one of those
emails arrived.

**Why there is no log.** `email_log:` is written by exactly one thing:
`email-center.tsx`, for sends made through the Email Center's own endpoint.
The owner-invite route in `index.tsx` does not use it. It calls
`fetch('https://api.resend.com/emails', …)` directly and, on success, records
only this:

    invitationSent = true; emailProvider = 'resend';

**And it throws away the one thing that could close the loop.** The success
path never reads `res.json()`, so Resend's message id is discarded. The
delivery webhook matches events to sends BY message id, so an invite can never
be matched to a `delivered` or a `bounced` — not now, and not after the
webhook is wired up. The failure path reads the body; the success path does
not.

So `owner_provision:…` for Josh says `inviteStatus: "sent"`, `provider:
"resend"`, `inviteNotice: ""` — and all that means is that Resend's API
answered 2xx. The comment on the webhook handler already says what that is
worth: *"there, accepted, with a message id, and looks identical to one that
bounced."*

**The delivery webhook has never recorded anything, for any path.** 73
`staff_notification_log:` rows, ZERO with a `delivery` block. The plumbing is
built and works — `resend-webhooks` is deployed with `verify_jwt = false`,
verifies the Svix signature and forwards inward (probed live: it answers its
own `{"received":false}` 401 rather than the gateway's
`UNAUTHORIZED_NO_AUTH_HEADER`, so the hard part is done). What is missing is
the endpoint being registered in Resend:

    https://plzsvzwwcdopnawtiwzm.supabase.co/functions/v1/resend-webhooks

**What it needs, in the order that pays:**

1. Register that URL in Resend (Eric's action, dashboard). Staff notifications
   immediately start carrying real delivery outcomes.
2. Make the invite path record its send the way `staff-notifications` does —
   read the message id off the Resend response and write a row the webhook
   scans. Without this, step 1 still leaves invites invisible, which is the
   case that actually cost somebody a week.
3. Worth considering: the inner route only scans `staff_notification_log:`. A
   second prefix, or one shared log, would cover the Email Center's rows too.

**Not a live-data task.** Step 2 is a backend change on a live sending path, so
it wants a branch first per §12. Step 1 writes no customer data.



---

## Every saveDual key, audited — five more lists with the roster's hazard

Eric, 2026-12-02: *"audit the saveDual keys"*, after the roster merge.

`saveDual(key, value)` writes the WHOLE value to `/kv/set` under
`<key>_<signed-in user id>`, last write wins. 17 call sites, 15 distinct keys.
Shapes read out of production rather than guessed from variable names:

### Arrays — a stale save can lose a ROW

| key | rows | who writes it | risk |
|---|---|---|---|
| `customer_portal_clients` | 5 | `CustomerPortal.tsx` | **worst** — losing one takes a customer's portal access |
| `media_library_items` | 6 | **two screens**: `MediaLibraryManager` and `PhotoImporter` | an import and an edit race each other by design |
| `companies` | 7 keys, up to 3 each | `simpleCompanyStore.ts` | a company record |
| `bp_properties` | 1 | `PropertyRevenueHub` (two call sites) | a property |
| `hr_payroll` | 0 | `HREmployeeHub` | empty today; it is payroll, so it will not stay empty |
| `hr_employees` | 2 | `HREmployeeHub` | **fixed** — merged, with explicit deletions |

`media_library_items` is the one to look at next after the portal clients: two
different screens own the same key, so this is not a rare concurrency window,
it is the normal path. Import some photos in one tab with the library open in
another and the import loses.

### Objects — a stale save loses a FIELD, not a record

`service_area_settings` (2), `bp_pai_profile`, `branding_profile_permanent`,
`company_branding_profile_backup`, `company_data_backup`. Last-write-wins on a
settings object is the ordinary cost of this pattern and not worth the
machinery.

### Never written at all

`module_manager_state` and `portals_hub_config` have no stored row. Both are
saved by a screen, so either nobody has used it or the write has never
succeeded — worth one look before assuming the former.

### What a fix costs, now that one exists

`rosterMerge.ts` generalises: it is already keyed on an id with email and name
fallbacks. The work per list is (a) add its key to the merge check and (b) give
its screen the `removedIds` treatment, because **a merge cannot tell a deletion
from a stale array** — that caught me an hour after the roster merge shipped,
when deleting an employee silently stopped working.

### TWO MORE DONE — 2026-12-02, on "we are getting rid of bugs its a must"

- **`customer_portal_clients`** is merged, and needed NO screen change: there is
  no delete path in `CustomerPortal.tsx` at all, so an absent row is always a
  stale array. Checked rather than assumed, and a test now fails if a delete
  path appears without a removal list beside it.
- **`media_library_items`** is merged, with `removedIds` from
  `MediaLibraryManager`. It also fixed a bug that predates all of this: the
  save effect was guarded `if (mediaItems.length > 0)`, so deleting the LAST
  item never persisted — the library emptied on screen and a reload brought
  everything back. The guard existed to stop an empty array wiping the library,
  which the server now does properly.

- **`hr_payroll`** is merged, and needed a rule the others did not. Payroll runs
  are money records with a lifecycle — draft → approved → paid — and merging by
  id with "the incoming row wins" is WRONG for them in a way it is right for an
  employee: two tabs, one marks a run paid, the other still shows it as a draft
  and saves for an unrelated reason, and the stale copy reverts it. So payroll
  rows are reconciled FORWARD ONLY, the same shape as `ACTIVE_OR_LATER` on job
  activation. The rest of the incoming row still wins — a corrected gross total
  is an ordinary edit; only the status is held back, and it records what it
  refused. No removal list: nothing deletes a run, which is checked by a test
  that fails if `setPayroll` ever starts filtering.

### THE LAST TWO — 2026-12-19, the audit is finished

- **`companies`** is merged, and `deleteCompany` now names what it removed.
  That was the only path that deletes one, so it is also the only place that
  needed teaching: `saveCompanies` takes `removedIds` and passes them through.
- **`bp_properties`** is merged and needed no screen change — `PropertyRevenueHub`
  adds and updates and has NO delete path, checked rather than assumed, the same
  way the portal clients were. A test fails if one appears without a removal
  list beside it.

All six lists are protected now. The settings objects are deliberately still
last-write-wins: losing a field off one of those is the ordinary cost of the
pattern, and worth less than the machinery.

**Still the right end state, and still not done:** per-person writes, so two
people editing the same ROW cannot silently lose one of the edits. The merge
makes that a lost field rather than a lost colleague, which was the point — but
it is a tolerated nuisance, not an absence of the problem.

**Why those three are not fixed here:** each needs its own screen taught to
report deletions, and each is a live list. Doing them all at once with nobody
to test them is how a quiet bug gets several times bigger. `hr_payroll` is the
one to do next of the three, because it is payroll and it is empty today — the
cheapest moment to change how it is written is before it holds anything.

---

## An invite can say "sent" when no email was sent

Found 2026-12-03, chasing why Joshua Parson could not sign in. Replaces an
earlier entry here that claimed Supabase Auth email was broken project-wide —
that was wrong, and the correction is the useful part.

**What is NOT wrong.** `POST /auth/v1/recover` returns 500 for every real
user, which looks alarming and is expected: this app does not use Supabase
Auth's mailer for anything. Signups are created with `email_confirm: true`
(commented "Auto-confirm since email server not configured"),
`resetPasswordForEmail` was removed from `/auth/forgot-password` long ago, and
`inviteUserByEmail` was deliberately abandoned so invites would not come from
Supabase's numbered no-reply sender. Real mail goes out through Resend from
the edge function. Probed live: the app's own `/auth/forgot-password` for a
real account returned `{"success":true}` and left a live `pwreset:` token,
which that route deletes when the send fails — so the Resend path works.

**What IS wrong.** `inviteStatus` is set to `'sent'` when EITHER the email or
the SMS went:

    inviteStatus: priorAccepted ? 'accepted' : (invitationSent || smsSent ? 'sent' : '…')

So "sent" does not mean emailed. Joshua's record is
`inviteStatus: "sent"` with `provider: null` and no `email_log:` row for his
address anywhere — the invite reported success and he never got an email. From
the desk that is indistinguishable from an invite that arrived and was
ignored, which is why it cost a week.

**Three gaps behind it, smallest first:**

1. **`inviteStatus` should say which channel.** One field cannot answer "did
   the email go" and "did the text go" at once. Record them separately; the
   send code already knows both.
2. **`/auth/forgot-password` does not write to `email_log:`.** The invite path
   does, through `recordProviderSend`, which is what the delivery webhook
   scans. A reset email therefore cannot be matched to a delivery or a bounce
   afterwards — the exact hole that made Joshua's invite unanswerable.
3. **Nothing watches the mail path.** A probe that sends through the real
   sender and fails loudly would have caught this the day it broke. Note it
   must probe the RESEND path, not `/auth/v1/recover` — that one is supposed
   to fail here, and a probe pointed at it would cry wolf for ever.

**Not a live-data task.** All three are code in this repo.

---

## Phoenix Exchange stopped growing in October — Hudson and Windham have never compiled

**Found 2026-12-06**, checking the Exchange at Eric's request.

**It is built.** 25 server modules, all mounted; twelve pages in `routes.tsx`
— listing, directory, category, claim, account, places, towns, business deals,
and three review screens. None of that is the problem.

**CORRECTION, same day.** This entry first said the Exchange "holds no
businesses". That was wrong, and wrong in the way that matters: I counted the
kv store, and the Exchange writes to real Postgres tables. It holds **1,110
organisations across three live towns**. The entry is kept rather than deleted
because the mistake is the reusable part — `kv_store_57095a78` is where most of
this app lives, which is exactly why it is the wrong place to look for the one
subsystem that does not.

**What it actually holds**, read 2026-12-06:

| town | status | last compiled | businesses |
|---|---|---|---|
| Manchester NH | active | 2026-10-06 | 897 |
| Salem NH | active | 2026-10-06 | 145 |
| Pelham NH | active | 2026-10-05 | 54 |
| Hudson NH | **hidden** | **never** | 0 |
| Windham NH | **hidden** | **never** | 0 |

And it is used: 416 `exchange_demand_event`, 235 category aliases, 180
categories, 28 `exchange_lead_event`, 2 claims.

**It is not adding companies.** 1,090 of the 1,110 arrived on 5–6 October in
one compile. Since then: one on 6 November, one on 3 December. Two in two
months.

So the Exchange is not empty — it is **stalled**, with two towns that have
never compiled at all, and the hourly job exists to compile one of them.

**The ingest has never succeeded.** `exchange-upkeep` is cron job 12, active,
`7 * * * *`, and the run log holds **60 runs between 2026-12-04 and
2026-12-06 with zero successes**. Every one of them:

    Overpass refused 521/522 … hudson-nh
    "Hudson has never been compiled, so it holds no businesses."

**The cause is upstream, and it is not ours.** The chain is
`exchangeIngestRun.ts` → `https://api.theblackphoenixcompany.com/__osm/interpreter`
→ `cloudflare/origin-proxy.js:112` → `https://overpass-api.de/api/interpreter`.

Our Worker is healthy — probed 2026-12-06, it answers 405 to a GET and 401 to
a POST with no secret, which is exactly right. The public Overpass endpoint is
not. Probed directly with a User-Agent:

    502 — "This Overpass API server is currently at capacity. All query
    workers are busy and the request queue is full… This public endpoint is
    intended for browser-based and human-operated tools."

So the Exchange's only source of businesses is a free shared service that is
saturated and that says in its own error message it is not meant for automated
use. Hammering it hourly is both ineffective and poor citizenship — its advice
is exponential backoff, and we retry on a fixed hourly cron regardless.

**What is already right, so nobody rebuilds it.** `exchangeIngestRun.ts`
already tells 429 apart from 502/504/521/522/524 and explains why the
distinction matters — one means we are being throttled, the other means the
far end is busy. The error strings are accurate and led straight to the cause.
The fault is the choice of endpoint, not the handling.

**The decision is Eric's, because it costs money or time:**

1. a commercial Overpass provider, or a dedicated mirror — reliable, has a bill;
2. self-host Overpass — no bill, real infrastructure to run;
3. bulk OSM extracts (Geofabrik) processed on our own schedule — no live
   dependency at all, and a better fit for compiling a town once rather than
   querying it hourly;
4. keep the public endpoint but back off properly and accept that a town may
   take days — only honest if the Exchange is not being sold on yet.

**Until one is chosen the Exchange cannot grow**: Manchester, Salem and
Pelham keep the businesses they have, Hudson and Windham stay hidden and
empty, and every hour the cron adds another failed row to the log.

### Why it stopped, and why no alert fired — Eric asked both, 2026-12-06

**Why no alert.** Nothing watches it, in three separate places:

- `exchangeUpkeepRoutes.tsx` and `exchangeIngestRun.ts` **never raise an admin
  alert**. A failed tick writes a row to its own log and nothing else.
- Those failures **never reach `app_error_log`** either, so the error feed and
  anything built on it cannot see them. Confirmed by querying it: the only
  Exchange rows in thirty days are four browser `Failed to fetch` on
  `/exchange/nearby` from 14 November.
- `attentionItems.ts` — the "needs you" feed — watches stuck payments, drifted
  quote schedules and failed mail. **It does not watch scheduled jobs at all.**

So a cron job can fail every hour for two months and the only trace is a
capped array in the kv store that nobody opens. That is the actual defect
here, and it is not specific to the Exchange: **no scheduled job in this app
has a watcher.** There are eleven of them.

**Why it stopped — honestly, the evidence does not survive.** The run log is
capped at `RUN_HISTORY` entries, which at hourly is about two and a half days,
and the failures are not in `app_error_log`. So the exact date it broke cannot
be recovered.

What the data does support: Manchester, Salem and Pelham compiled on 5–6
October and still hold their businesses. Hudson and Windham have
`last_compiled_at` **null** — the job has never once succeeded on them. So it
did not so much stop as never get past the first three towns, and whether
Overpass has been saturated throughout or something changed in October cannot
be told from what is retained.

**That is the thing worth fixing first** — not the endpoint. A system that
cannot say when it broke will not be able to prove the fix worked either.

**Not a live-data task**, except that turning the cron off, or changing what it
points at, affects production.

---

## Authorisation sweep of all 431 server handlers — 2026-12-05

> **Note, 2026-12-06.** This section was committed in `a8fe910f5` and pushed to
> `main`, then disappeared from `main` — one of three commits from another
> session rewrote this file rather than appending to it. Restored here with the
> other session's entries left intact. It is the hazard CLAUDE.md §11 describes;
> append to this file, never rewrite it.



Done while closing Eric's *"i dont want people having access to things they are
not suppose to"*. **The server held up.** One real hole, fixed
(`POST /notifications/admin-alert` spread the caller's body onto the alerts
panel — see `tests/adminAlertInjection.test.ts`).

### How the sweep went, because the method matters more than the number

A regex over named guard helpers reported **214** handlers with no
authorisation. Better patterns took it to 126, then 87. **Nearly every one was
a false positive**, and each in a different way:

| looked unguarded | actually |
|---|---|
| `GET /kv/get-by-prefix` | `requireKvStaff` |
| `GET /time-tracking/employees` | `requireAdmin` |
| `GET /customers` | `customerAdmin` |
| `PUT /compliance/:orgId` | `complianceOrgIds` — staff, or your own org |
| `POST /plan-tiers/:id/stripe-price` | inline `['owner','admin',…].includes(role)` |
| `PATCH /territory/customers/:id/status` | delegates to a factory that checks |
| `GET /messaging/conversations/:userId` | filters by the VIEWER, ignores the path id |
| `GET /invoices`, `/work-requests` | role-aware: records for staff, a projection for a customer |

There is also a tiered global gate — `authTier(path, method)` in `index.tsx`
returns public / user / admin, and `AUTH_ENFORCE` is **on**, proven by request:
13 of 15 sensitive endpoints answer `Sign in required.` to the public key, and
the two that answer (`giveaways`, `business-profiles`) are public by design.

**So do not re-run a grep and panic.** A count is not a finding. The real
surface is: tier `user` in the global gate AND no check of any kind in the
handler — and that has to be confirmed by reading the handler, because guards
hide in factories, inline role arrays and shared helpers.

### What is NOT fixed, and needs Eric's call before it can be

Three endpoints are open to any signed-in account and I could not close them
safely, because customer-facing screens call them:

- ~~**`GET /labor-rates/get`, `GET /pricing-config/get`, `GET /labor-tasks/get`**~~
  **ANSWERED AND FIXED, 2026-12-06.** Eric: *"the labor rates are internal cost
  basis, customers shouldnt see them"*, *"labor rates are internal only"*. All
  three now require `isTrustedStaff` (`requireCostBasisStaff`). It was worse
  than a network-response leak: `DeckQuotePanel` renders the hourly rate and
  the margin percentage on screen, so a customer in the design centre read
  both. The panel withholds the money block on a 403 rather than computing
  with a zero margin, which would have understated the job.
  **What remains:** the customer now sees material lines and no total there. A
  customer-facing figure has to come from the server pricing the whole job —
  `tasks/instant-estimate-for-the-customer.md`, which still has open questions.

- **`/product-ads/*` writes** (`create-bulk`, `PUT`/`DELETE /:id`) — called by
  `ProductAdCreatorClient` and `ClientWorkRequestForm` as well as the staff
  `AdStudio`, so a blanket admin check would break a customer form. Needs the
  client path separated from the staff one first.

Neither is a data leak today — both would need a signed-in portal account, and
neither returns customer records. Recorded rather than guessed at.


---

## The content centre and on-call are priced, modelled, and unsellable — 2026-12-06

Found while pointing the stale pricing constants at the catalogue. **Not a
defect in the modelling — that part is right.** It is revenue that is fully
designed and cannot currently be taken.

### What is actually there

The content centre is add-ons, exactly as Eric ruled on 2026-09-28: bought on
top of the portal an account already has. Production holds **18 content
records** — Solo $79, Studio $199, Agency $499 — across the six buying
audiences (`vendor`, `subcontractor`, `advertiser`, `condo_association`,
`property_manager`, `landlord`), plus **6 on-call records** for three of them.

**Every one is `active: false` with no Stripe price.** That is deliberate and
documented: an add-on with no Stripe price cannot be bought, so publishing it
switched on would offer a plan that fails at checkout in front of the customer.

### What that means commercially, stated carefully

It does NOT mean the content centre is unreachable. `EnterpriseContentCenter`
is gated by nothing — anybody signed in can open it. What the subscription
sells is **metered capacity**: model calls, renders, reels and seats, enforced
by `aiSpend` against a free backstop its own comment gives as 300 calls and 10
renders a month.

So the position today is that everyone gets the backstop and nobody can pay for
more. (An earlier note of mine said "the content centre cannot be bought at
all", which overstated it — the screen is open; the capacity is what is
unsold.)

### CORRECTED, 2026-12-06, hours after the above was written

**The paragraph that was here was wrong, and it was wrong in the expensive
direction: it would have had somebody commission a build that already exists.**
It said, following U3b, that add-ons could not be sold because a checkout would
make the webhook overwrite the tier, and that it needed Stripe
subscription-item work.

That work is **done**. `POST /plan-add-on` adds a line item to the subscription
somebody already has rather than opening a second one — its own header says
"the answer is not a safer checkout, it is not opening one". The tier stays in
line item zero, `bp_tier_id` is never touched, the subscription's `bp_add_ons`
metadata is updated in the same call so the `customer.subscription.updated`
event carries the purchase, and the webhook reads `bp_add_ons` and writes
`addOnIds` onto the grant. Proration is Stripe's `create_prorations` on
purpose, so somebody adding on-call at 2am is not charged in that moment.

It is reachable, too: `SubscriptionAddOnsPanel` is mounted in the vendor and
advertiser portals and posts to that route.

**So nothing is blocked and nothing needs building.** What customers see today
is that panel saying "There are no add-ons published for your plan yet",
because all 24 records are `active: false` with no Stripe price.

### What it actually takes, which is not an engineering project

Create the Stripe price for each add-on and switch it on. Pricing and Packages
already has those buttons — U2b added them so an add-on can be priced exactly
the way a tier can, through one handler parameterised by kind.

That is Eric's to do, or to ask for: it decides what the business charges, and
it creates real objects in Stripe. Nothing in the code is waiting on anybody.

### The small untidy thing beside it

Three **superseded** `plan_tier:content:*` records are still in production —
Solo, Studio and Agency as a `content` AUDIENCE. `contentAddOns.ts` says these
"stop being `plan_tier:content:*` — which nobody could ever reach, because no
account can be on the `content` audience". The add-ons carried their figures
across verbatim; the old tier rows were never removed.

They are harmless — inactive, unpriced, unreachable — but they make the
catalogue read as though it holds a content ladder, which is what sent this
session down the wrong path for a while.

**Removing them is a write to live catalogue data and needs Eric's go-ahead.
Do not delete them on the strength of this entry.**

### The one decision left

Whether to sell this capacity, and at what figure. The $79 / $199 / $499 rungs
were carried across from the old content tiers verbatim — nothing was repriced
when they became add-ons — so they are last year's numbers rather than a
decision anybody has taken recently. Eric's own rule is market average for New
Hampshire plus ten percent, which nobody has applied to these.

Everything downstream of that decision is built.

---

## The Content Library is per company; the Content Studio is not — 2026-12-06

Eric, confirming the shape of the platform: *"yes this has multiple companies"*.
Production holds **three**, and they are not test rows:

| company_id | name | where | content pieces |
|---|---|---|---|
| `company_1779134832918_fmecvpu0y` | The Black Phoenix Company | Salem, NH | 3 |
| `company_1781371229574_a03bpsenj` | The Black Phoenix Company | Boston, MA | 0 |
| `company_1779134613265_5c5gi7cde` | Black Phoenix Builds | Salem, NH | 0 |

### The inconsistency

`cms:piece:` records carry a `company_id`, and `/content-pieces` refuses to
answer without one — it returns `[]` rather than everything, which is the right
way round. So the Content Library is properly multi-tenant.

`content-studio.tsx` is not. Three global keys, no company anywhere in them:

```
content_studio:brand_kit     the voice, audience, rules and palette
content_studio:pack:<id>     every generated content pack
content_studio:plan          the 30-day calendar
```

So all three companies share one brand voice, one pack shelf and one calendar.
The brand kit is the one that bites: `loadBrandContext()` feeds it into the
reel writer, the composer, the SEO Engine and Creative Studio, so **whichever
company you are in, the output is written in the voice of whoever edited the
kit last.** Two of these companies have the same name and different cities, so
the mix-up would not even look obviously wrong on screen.

### Said plainly, because I caused half of it

On 2026-12-06 I wrote a brand kit for the Salem company at Eric's request. It
is global, so Boston and Black Phoenix Builds are now also being written in
Salem's voice. That is an improvement on the generic fallback they had before —
`"No brand kit set; use a clean, professional, confident tone"` — but it is not
correct, and it is only invisible while nobody generates from the other two.

### FIXED the same day, once Eric said what the companies are

Eric: *"fix it black phoenix builds is the construction and junk. the black
phoenix company is ecommerce"*. So they are genuinely different brands and the
answer is per company, not one house voice.

Done:

- The three stores are keyed `content_studio:<companyId>:…`, with the company
  resolved once in middleware from `?companyId=` or either spelling in the
  body, and read through one accessor so no route parses the request itself.
- The SEO engine and Creative Studio pass a company through to the loaders.
  They have no company of their own, so they read it off their request.
- Six assertions in `tests/contentStudioIsPerCompany.test.ts`. The one that
  matters most forbids a bare `loadBrand()` or `loadBrandContext()`, because
  that is the whole bug in one line: it compiles, it returns the shared kit,
  and the copy comes out in the wrong brand's voice with nothing on screen
  looking wrong.
- The brand kit written earlier that day was construction copy, so it moved to
  **Black Phoenix Builds** and its `brandName` was corrected — it had the
  ecommerce company's name on it. The two content pieces about deck posts moved
  with it.
- The Boston company record was removed at Eric's request. It was never in the
  `companies` table — only inside three `companies_<userId>` KV arrays whose
  accounts no longer exist in `auth.users` — so it was already invisible to the
  tenant check. Its element was removed from each array; your two Salem
  companies were left untouched. A `data_backup_` blob still mentions it, and
  was deliberately left alone, because editing a backup to match the present
  defeats the point of having one.

### What is left, and it is Eric's to write

**The ecommerce company has no brand kit.** `The Black Phoenix Company`
(`company_1779134832918_fmecvpu0y`) is the ecommerce side and nobody has
described its voice, so anything generated for it falls back to the shared
legacy kit — which now holds construction copy. Writing an ecommerce brand kit
is a decision about how that business sounds, not a mechanical step.

**And the legacy key still has readers.** Any screen that does not yet send
`companyId` reads the old global record. That is deliberate so nothing went
unbriefed mid-change, and it is logged every time it happens. Once the screens
send a company, `content_studio:brand_kit` has no readers and can be deleted —
check the logs for "named no company" before deleting it.

---

## The company mark is one image stored in three places — 2026-12-07

Eric: *"its the same logo as my other company"*, *"the one on the main landing
page"*. He is right, and it is worth writing down because it is not obvious
from any screen.

All three are **byte-identical**: 187,860 bytes, md5 `f843f49d49ee`,
1080x1080 PNG.

| where | url ends | changed by |
|---|---|---|
| `public/bpb-phoenix-logo.png` | `bpb-phoenix-logo.png` | **a deploy** — it is a build asset, also `REEL_LOGO`, the mark in the corner of every reel |
| storage, company-wide | `company-logo.png` | upload. What `public_branding_profile` and the public site serve |
| storage, Builds' folder | `company_…5c5gi7cde/logo_primary.png` | upload |

**Nothing is broken and nothing needs fixing today.** The hazard is only this:
replacing the logo means replacing three files, and one of them ships with the
code. Change the two storage copies and the reels keep the old mark until
somebody deploys; change only the landing-page asset and every document and
portal keeps the old one.

**A correction, recorded because the record should not flatter me:** on
2026-12-07 I pointed both company rows at the landing page's static asset,
thinking it was the canonical one. That was backwards — it would have made the
logo changeable only by deploying, when the app is built to let it be changed
by upload ("Fix My Logo" writes the storage copy). Reverted the same minute.
The one real gap found on the way is fixed: **Black Phoenix Builds had an empty
`logo_url`**, so anything reading that field for Builds got nothing. It now
holds Builds' own copy of the same mark.

If the three copies are ever worth collapsing, the direction is storage, not
the build asset — and `REEL_LOGO` in `src/app/lib/showreels.ts` is the one
reference that would have to change with it.

---

## ~~25 pages throw on unexpected data~~ — FIXED 2026-12-13

> **All 25 render under the fixture now.** `npm run smoke -- --mobile --only
> <the 25>` reports **25 rendered, 0 threw**, where it reported 25 threw on
> 2026-12-07. The entry is kept because the shape of the bug is worth reading:
> every one of them was a page trusting that a payload carries a field, and the
> throws came in LAYERS — guarding the first read revealed the second, and two
> pages took five rounds. Where the rows come through one door the fix is
> there (`asInvoice`, the CRM's `setContacts`, the board's `setJobs` and
> `setPeople`); where a lookup table was indexed by a server value the fix is a
> fallback that renders the word as it came.
>
> The layout half below is unchanged and still open.

## The original entry, kept — 2026-12-07

> **CORRECTED THE SAME DAY. The original heading read "25 PAGES CRASH AT PHONE
> WIDTH" and that was wrong.** It is left described here rather than quietly
> swapped, because it was pushed, and because the mistake is the instructive
> part: two sweeps were compared that differed in more than the thing being
> blamed.
>
> `--mobile` does three things at once — sets the window to 390px, forces one
> page per document, AND installs a fetch fixture that answers every API GET
> with one generic blob. The plain sweep installs no fixture. So "desktop 0
> threw, phone 25 threw" was never a width comparison.
>
> Proved by installing the fixture at desktop width: **the same pages throw
> there too**. And the two that looked width-specific threw 2-then-1 at desktop
> and 1-then-2 at phone across repeated runs — they are flaky, not narrow.
>
> **Nothing here is evidence that a page breaks on Eric's phone.** What it is
> evidence of is below, and it is still worth having.

Eric: *"we really need to scan every page to make sure that mobile view is
working"*. It is not. This is the finding of that sweep, and it is worse than
layout.

### What was actually measured

| sweep | fixture? | result |
|---|---|---|
| `smoke --all` (desktop) | no | 393 rendered, **0 threw** |
| `smoke --mobile --all` (390px) | **yes** | 368 rendered, **25 threw** |
| same 9 pages, desktop, fixture forced on | yes | **6-7 of 9 threw** |

The fixture is the variable. It answers every `/functions/v1/` GET with one
generic body — the same `items` / `invoices` / `customers` rows for every
screen — so a page reading a shape that body does not carry gets `undefined`
and dies on `.reduce`, `.map` or `.color`.

**So the real finding is robustness, not mobile: 25 pages throw rather than
degrade when the API hands them a shape they did not expect.** That matters —
a real API does return the unexpected: an error object, an empty body, a
renamed field, a half-written record. These pages take the whole screen down
instead of showing an empty state. But it is a different bug, with a different
urgency, from "it breaks on a phone".

### All 25, grouped by cause — one fix should close each group

| error | pages |
|---|---|
| `reading 'color'` | crm, customer-management, customer-management-hub, unified-crm |
| `reading 'toFixed'` | affiliate, financial-reconciliation, refer, referral |
| `.map is not a function` | check-my-companies, enterprise-coding-tracking, subcontractor-portal |
| `reading 'reduce'` | **estimates, invoice** |
| `reading 'active'` | scheduling-board, work-board |
| `reading 'icon'` | digital-products-admin, marketplace-admin |
| `reading 'length'` | exchange-towns, video-studio |
| `reading 'filter'` | lead-crm, leads |
| `reading 'slice'` | autopilot-campaigns |
| `reading 'fulfils'` | **pricing-and-packages** |
| `reading 'toLocaleString'` | supplier-management-hub |
| `reading 'replace'` | waste-disposal-tracking |

**Start with `estimates`, `invoice` and `pricing-and-packages`** — the first
two are money documents and the third is where prices are created. Not because
they are broken on a phone (they are not known to be), but because a page that
throws on an unexpected payload is one bad deploy away from being blank for
real.

Eric was told on 2026-12-07 to go and press buttons on `pricing-and-packages`
and then told it crashes on a phone. **That retraction matters more than the
finding:** there is no evidence it does.

### And the layout half is unaffected by all of this

The 390px measurements below stand. They are geometry of what actually
rendered, not inferences from a comparison — though the fixture decides what is
on the screen being measured, so a finding about a specific row or control is
worth confirming by eye before anybody rebuilds a component around it.

### How to reproduce one

```
npm run smoke -- --mobile --all        # the whole sweep, ~25 minutes, 1 page at a time
```

`--mobile` forces one page at a time because the measurement needs its own
window, and `--all` is required — without it the sweep only runs pages affected
by the current diff, so a clean tree measures almost nothing. That is how this
stayed hidden even though the flag has existed for a while: the obvious command
reports on fifteen modals and says everything is fine.

Per-page detail, including every measurement, is in
`node_modules/.smoke/last-run.json`.

### The layout findings, which are the smaller half

**12 pages reach past 390px — UNVERIFIED, and not verifiable from outside.**
Checked 2026-12-07 with `scripts/phone-shot.mjs` at a true 390px viewport:
**nine of the twelve bounce to `/login`** and the other three land on
`/customer-portal-app`. Not one of them could be measured without a session,
which means the harness's numbers for them came from mounting those components
with no auth either — the same condition that produced three artifacts
elsewhere in this entry.

Treat the list below as a list of pages to LOOK at on a phone, not as findings.
Auditing them properly needs a signed-in browser.

The one reachable page in that set, `/customer-portal-app`, reports a flex row
reaching 1600px — and that is deliberate: the tab strip is `overflow-x-auto
flex-nowrap` with a comment saying a half-visible tab at the edge "reads as
'more this way' rather than as a cut-off mistake". Not a defect.

The original list: `pai`, `property-ai` and
`property-ai-enterprise` are the extreme at **1045px** — nearly three screens
wide. Then `enterprise-email` 517, `portal-global-settings` 454 (an input),
`code-tracker` 420 (an input), `live-chat` and `live-chat-manager` 412,
`module-access-control` and `module-manager` 405, `subcontractor-enterprise`
398, `change-order-camera` 394.

**24 pages hid a control underneath something else — SIX OF THEM WERE THE
HARNESS, fixed 2026-12-07.** The remaining list is below the correction.

The harness mounts a page component alone: no nav, no header, no spacer. Nine
sticky bars offset themselves by the app header's height so they do not end up
underneath it, and with nothing above them that offset pushed the bar DOWN over
the first rows of the page. Sticky does not reflow its siblings, so the overlap
was real geometry and the check reported it faithfully — it just cannot happen
in the app. `smoke-entry.tsx` now sets `--app-header-h: 0px` on the mobile
container, which is the height the header actually has in that document.

That removed the "Punch in under Timesheet" finding on `admin-dashboard` and
`employee-portal`, and the "+ Connect Store" finding on the four materials
pages.

**It did not remove a real defect that chasing it found.** Those nine bars were
pinned at a hardcoded `top-16` — 4rem — while the header is
`calc(4rem + env(safe-area-inset-top))`. They agree on a laptop and on a phone
with no notch; on a notched iPhone the header grows and the bar does not, so it
sits about fifty pixels too high: underneath. `OwnersDashboard` already carried
that fix and the reason ("that is the overlap reported from an iPhone"); the
nine others never got it. Now all of them read `UNDER_APP_HEADER` from
`lib/underAppHeader.ts`, with four assertions in
`tests/stickyBarsClearTheHeader.test.ts`.

**What is left after the correction, re-measured:**

- ~~A search input collapsed to 54px wide~~ — **ALSO THE HARNESS. Checked
  2026-12-07, markup not changed.** Five pages report the input at *exactly*
  `54x49`: `blog-manager`, `catalog-pricing`, `exchange-services`,
  `first-refusal`, `product-catalog`. Different components, different pages,
  identical numbers — and `smoke-entry.tsx` names that signature itself:
  "the signature of contamination rather than a defect, because a real layout
  bug does not land on the same number everywhere."

  The markup is right in each case: `relative flex-1 min-w-[200px]` wrapper,
  `w-full` input, icon absolutely positioned at `left-3`. At 390px with 24px
  page padding the row has 342px to work with and the input cannot be 54.
  Measured geometry says the whole filter row spans about 183px — roughly half
  the viewport — so the page, not the input, is being measured narrow.

  **Partly fixed 2026-12-07, and honestly only partly.** `measure()` ran two
  animation frames after commit. Nearly every screen here animates in through
  framer-motion (`initial={{ opacity: 0, y: 30 }}`), web fonts have not swapped
  by then, and the fixture fetch has not resolved — so it was measuring a page
  mid-entrance. It now waits for `document.fonts.ready` and then samples until
  two consecutive readings agree.

  That removed the false finding on `catalog-pricing` and `product-catalog`.
  **It did not remove it on `blog-manager`, `exchange-services` or
  `first-refusal`, which still report exactly `54x49`** — so settling was one
  cause and not the only one. The remaining three are still not to be trusted:
  identical numbers across different components is still the contamination
  signature, and the markup in each is still correct.

  Chasing it further was abandoned deliberately. Driving the harness by hand
  landed on the login page rather than the component under test, which is more
  harness archaeology than the finding is worth. **The higher-yield path is a
  signed-in browser against the real app** — see `scripts/phone-shot.mjs`.
  `invoices` reports `62x52` for a slightly different component — same shape of
  wrongness, different constant.
- **"Advertise Here" under a heading** on `landing`, `directory` and
  `demo-landing-page`. Note the standing instruction not to restyle the
  landing page: this is a repair to an untappable control, not a redesign.
- **"Quote to Contract Workflow" under a 12x5 `path`** on `dashboard`,
  `unified-dashboard` and `stakeholder-hub`. Probably a decorative arrow
  INSIDE the button rather than something covering it — worth confirming
  before touching, because a child overlapping its parent is a whole class of
  false positive this check can raise.

### What the covered-control check is worth, as of today

Three of its findings were chased on 2026-12-07 and **three were the
instrument**: the sticky-bar offset (fixed in the harness), the 54x49 search
inputs (unexplained, likely a measurement-timing bug), and probably the 12x5
`path` sitting "over" a button it is a child of.

That is not an argument for deleting the check — it found the real notched-
iPhone offset bug that nine files carried, which nothing else would have. It
is an argument for **not treating its output as a worklist until the timing
question above is answered**, and for confirming anything it reports on a real
phone before rebuilding a component around it.

The honest way to get a trustworthy mobile list today is Eric's iPhone, or a
real browser at 390px against the live site — not this harness.

The original list, for the record:

- **"Punch in" under "Timesheet"** on `admin-dashboard` and `employee-portal` —
  the worst of these operationally, because punching in is done on a phone, in
  a van, by somebody who is not going to debug it.
- **"+ Connect Store" under the tab strip** on all six materials pages.
- **"Advertise Here" under a heading** on the six landing pages. Note the
  standing instruction not to restyle the landing page — this is a repair to an
  untappable control, not a redesign, and should stay minimal.
- **A search input collapsed to 54px wide, under its own magnifier icon**, on
  `blog-manager`, `catalog-pricing`, `product-catalog`, `exchange-services`,
  `first-refusal` and `invoices`. The overlap is a symptom; the input losing its
  width is the bug.
- **"Quote to Contract Workflow" under "People"** on `dashboard`,
  `unified-dashboard` and `stakeholder-hub`.
- **The quote editor's "What the job is." textarea under the quote header** —
  Eric's own desk.

**One field will zoom iOS and never zoom back:** a 14px `select` on
`exchange-business-deals`. Three lines of CSS; see
`tests/mobileFieldZoom.test.ts` for why the rule it needs must live outside any
`@layer`.

### Two things the sweep says about itself, worth believing

**113 pages rendered almost no controls**, and the report says plainly that a
clean score there means the harness never saw the screen rather than that the
screen is fine. So 25 crashes and 12 bleeds are a floor, not a total.

**2,616 controls measure under 40px, and that is NOT a finding** — the 44px
floor sits behind `@media (pointer: coarse)`, which a desktop browser never
matches. Confirming tap sizes needs a real device, which is Eric's phone and
not this harness.
## ~~Twelve agents are stoppable but invisible~~ — FIXED 2026-12-15

> **All twelve are declared.** Each route was read off its router mount, which
> is why this waited for a change of its own: a wrong route is worse than a
> missing one, because `delegable` resolves it from the registry and never from
> the model, so a wrong entry sends Phoenix into a 404 and reads as the agent
> being broken.
>
> | agent | route |
> |---|---|
> | advertising | `/advertising/images/generate` |
> | bid-intake | `/bid-intake/read` |
> | content-studio | `/content-studio/package` |
> | creative-studio | `/creative-studio/generate` |
> | house-capture | `/house-capture/analyze` |
> | marketplace | `/marketplace/generate-image` |
> | page-pilot | `/page-pilot/generate` |
> | plan-catalog | `/plan-draft` |
> | project-vision | `/project-vision/analyze` |
> | property-inspections | `/inspection-plan/:id` |
> | seo-engine | `/seo-engine/articles/generate` |
> | store-ai-pricing | `/store-ai-pricing/suggest` |
>
> `KNOWN_UNDECLARED` in `tests/noModelCallEscapesTheKillSwitch` is now empty and
> stays that way: a new agent writing rows under an undeclared name fails that
> test the moment it is written.
>
> **None is delegable**, deliberately — being visible and being Phoenix's to
> call are different decisions, and every one of these spends on an image,
> publishes under the company name, or prices something.
>
> **And the thing the registry exists to surface, surfaced: all twelve have
> NEVER RUN.** Zero `ai_call_log` rows between them, checked 2026-12-15. They
> are declared `live` because a screen calls each one, so `reconcile()` now
> reports twelve silent agents — which is the question worth asking, and
> exactly the condition that nearly got a second SEO engine built on 2026-12-02.
> `property-inspections` brought a new domain, `property`, because an
> inspection is not a permit, a plan or a quote.

## The original entry, kept — 2026-12-07

Found while closing the kill-switch gaps Eric asked for: *"lets put a kill
swich in to protect from ai also i dont want my buisness to be leaked out of
this app."*

**The protection is fine.** Each of these goes through `recordedAnthropic` or
`recordedOpenAIFetch`, which assert `assertAiAllowed` before the request
leaves, so a global stop halts every one of them.

**What they are not is visible.** They write `ai_call_log` rows under names
`agentRegistry.ts` does not declare, so `agent_registry` under-reports, asking
Phoenix "what agents do we have" still misses them, and none can be stopped by
name rather than globally:

    advertising        bid-intake        content-studio    creative-studio
    house-capture      marketplace       page-pilot        plan-catalog
    project-vision     property-inspections                seo-engine
    store-ai-pricing

**Seven of the twelve already have a resolved route**, read off their router
mounts:

| agent | route |
|---|---|
| advertising | `/make-server-3eae23a6/advertising/images/generate` |
| creative-studio | `/make-server-3eae23a6/creative-studio/generate` |
| plan-catalog | `/make-server-3eae23a6/plan-draft` |
| project-vision | `/make-server-3eae23a6/project-vision/analyze` |
| property-inspections | `/make-server-3eae23a6/inspection-plan/:id` |
| bid-intake | `/make-server-3eae23a6/bid-intake/read` |
| house-capture | mount + `/analyze` — mount still to confirm |

The remaining five — `content-studio`, `marketplace`, `page-pilot`,
`seo-engine`, `store-ai-pricing` — mount their routers in ways the scan did
not resolve and need reading by hand.

**Not guessed, deliberately.** A wrong route in the registry is worse than a
missing one: `delegable` resolves the route from this file and never from the
model, so a wrong entry sends Phoenix into a 404 and the failure reads as the
agent being broken.

**The gate is shut behind them.** `tests/noModelCallEscapesTheKillSwitch.test.ts`
carries these twelve as a named baseline and fails on a thirteenth, and fails
again if one is declared without being struck off the list. Shrink it, never
grow it.

---

## Job receipts are in a public bucket — 2026-12-07

**Proved by request, with no credentials sent at all:**

```
GET /storage/v1/object/public/make-57095a78-images/job-receipts/2026/12/<name>.jpg
HTTP 200   content-type: image/jpeg   1,875,134 bytes
```

A photographed receipt — vendor, amounts, date, whatever else is on the paper
— served to anybody who has the URL. Twenty-one objects, the most recent 4
December. `job-notes/` photographs sit in the same bucket.

**Not enumerable, which is the only good news.** An anonymous list of the
bucket returns `[]`, and the filenames carry a timestamp plus a random suffix,
so they cannot be guessed. The exposure is every URL that has ever been
copied, logged, emailed or put in a job record — and those URLs never expire.

### How it happened

`image-upload.tsx` is honest about what it is, in its own header: *"Logos and
brand assets must display forever, so this uses a PUBLIC bucket and returns
permanent public URLs (unlike media-library's 24h signed URLs)."*

`JobDetail.tsx:308` then calls that same route with a different folder name:

```ts
const url = await uploadPhoto(dataUrl, 'job-receipts');   // and 'job-notes'
```

A route built for public brand assets, reused for private financial documents
by passing a string. Nothing in the call site says the destination is world
readable, and nothing in the route refuses a folder that should not be.

### Why it is not fixed in the same change that found it

**Flipping the bucket breaks two things at once.** Company logos live in it and
are meant to be permanently public; and the twenty-one receipts already hold
public URLs inside job records, so making the bucket private 404s every receipt
a staff member tries to open — on a live app, for data that is evidence of what
a job cost.

### What the fix actually is — NEEDS ERIC'S GO-AHEAD

1. A private destination for `job-receipts` and `job-notes`, alongside the
   public one rather than instead of it, so logos keep working.
2. Store the object PATH on the job record, not a URL.
3. A read route that signs on demand, the way `media-library` and the rental
   portal's `createSignedUrl` already do.
4. Move the twenty-one existing objects and rewrite their stored URLs in the
   same step — a receipt that stops opening is worse than one that is exposed,
   because the first is noticed immediately and the second has already happened.

Step 4 writes to live job records, so it does not get done without Eric saying
so — see [[never-write-to-live-customer-data]].

### CLOSED, 2026-12-08

**Nine objects, not twenty-one** — the 21 was the bucket's whole object count;
seven receipts and two note photographs were the part that should never have
been public. Logos and website images are the rest and stayed where they are.

Done in three deliberate steps, in this order, because the other order breaks
every historical receipt:

1. `image-upload.tsx` gained a private sibling bucket and an **allowlist of
   private folders** — an allowlist of private rather than a denylist of
   public, because forgetting an entry on the latter is what caused this.
   Private uploads return `storage://bucket/path`; `/job-financials/snapshot`
   signs them for an hour on the way out.
2. `mediaSigning.MOVED_FROM_PUBLIC` taught the signer that `job-receipts/` and
   `job-notes/` in the public bucket now live in the private one — checked
   BEFORE the private-set test, because the bucket in an old URL is the public
   one and would otherwise be dismissed as "leave it alone". **This is the part
   that stays**, and it is why no job record had to be rewritten.
3. A one-shot, flag-guarded, fired-and-not-awaited from the boot block — no
   endpoint to reach and no secret to handle, because a route that bulk-deletes
   storage is a capability this codebase should not grow. Copy, read back,
   compare bytes, then delete. It has run and both it and its call are deleted.

**Verified, not assumed.** All nine are in `make-57095a78-private`;
17,356,443 bytes in, 17,356,443 bytes out, so nothing was lost. The exact URL
that served a 1.8MB receipt with no credentials now answers 400, the private
bucket refuses unsigned reads, and a logo in the public bucket still answers
200. The flag `media:relocate:job-private:v1` names every path it moved.

**The lesson worth keeping** is not the bucket. It is that `image-upload.tsx`
decided where a file lived from a string the caller passed, and nothing in the
call site said the destination was world-readable. A receipt went public
because somebody typed a folder name.


---

## ~~The landing page is clipped on every iPhone width~~ — WRONG, 2026-12-07

> **RETRACTED WITHIN THE HOUR, AND THIS ONE WAS MINE.** The landing page is
> fine at 390px. Measured at a real phone viewport it reports
> `scrollWidth: 390` against `innerWidth: 390` and an EMPTY list of elements
> overflowing the right edge. Nothing is clipped.
>
> **Edge clamps its headless window to about 492px.** `--window-size=390,844`
> does not produce a 390px render; it produces a 492px render that the
> screenshot crops to 390. So the "clipping" was the crop, on both sides,
> which is exactly what a centred 492px layout looks like through a 390px
> window.
>
> The giveaway was in front of me and I read past it: the 390 and the 500
> captures had the title at *identical size and position*. A page that reflows
> looks different at a different width. One that is merely cropped does not.
>
> `scripts/phone-shot.mjs` now does it properly — CDP device metrics, and it
> prints `innerWidth`, `scrollWidth` and the overflowing elements beside the
> picture, so the next person reads a number before they read an image.
>
> What remains true from the entry below: nothing. It is kept because a wrong
> finding that was pushed should be visible as wrong rather than deleted.

## The original entry, which was wrong — 2026-12-07

Found by pointing a real browser at the LIVE site instead of the harness, which
is what Eric asked for after three of the harness's findings turned out to be
the instrument. This one is the opposite: **the harness missed it entirely**
(`landing` is not in its twelve bleeders) and it is plainly visible in a
screenshot.

`https://theblackphoenixcompany.com/` at phone width, headless Edge,
`--window-size=<w>,844`:

| width | result |
|---|---|
| **390px** (iPhone 14/15/16) | clipped both sides — "Phoenix Compan**y**" cut, "Transforming Sp…", the Junk Removal button's left edge cut, "Advertise Here" off-screen, the sponsored row and gallery run off |
| **430px** (iPhone Pro Max) | still clipped — "Sign In" cut, "Transforming Space" missing its ending, "Advertise…" cut |
| **500px** | clean. Everything fits: both header buttons, the full title and tagline, "Advertise Here ↗" |

So the home page — the first thing every visitor sees, on the device most of
them are holding — does not fit any iPhone. The effective minimum width is
somewhere between 430 and 500.

### Why it is clipped on BOTH sides, which is the clue

Normal overflow runs off the right only. Content cut at both edges means it is
centred inside a box wider than the viewport, so something in the centred
column refuses to shrink below roughly 500px and the surrounding `justify-center`
pushes the excess out of both sides.

**It is not the global flex fix, and it is not a missing phone rule.**
`globals.css` already sets `min-width: 0` on every `.flex > *` and
`.inline-flex > *`, and that block sits in `@media (max-width: 640px)` — a
pure width query, so a desktop browser at 390px applies it exactly as a phone
would. Whatever is holding the width open is something that rule does not
reach: an explicit `min-w-[…]`, a grid track, or a `whitespace-nowrap` run.

### Before fixing it, read this

The landing page carries a standing instruction not to restyle it. **This is a
repair — content is cut off — not a redesign**, but the fix should be the
smallest thing that lets the centred column shrink, and it should be checked at
390 and 430 against the screenshots above rather than by eye on a laptop.

Captures are in the session scratchpad as `live-390.png`, `live-430.png` and
`live-500.png`; they are easy to regenerate:

```
msedge --headless=new --disable-gpu --hide-scrollbars \
  --window-size=390,844 --screenshot=out.png \
  --virtual-time-budget=9000 https://theblackphoenixcompany.com/
```

### And the lesson about the two tools

The harness mounts a page alone and measures it; it invented three findings
today and missed this one. A real browser against the live site, at a stated
width, with a picture at the end, found a customer-facing defect in one
command. **For anything about layout, screenshot the live site first.**

---

## The Exchange: two dead ends measured, and the one road that is open — 2026-12-08

The per-tick compile and the retry both work exactly as designed and the
Exchange still has not compiled a town. Eight hours of ticks, every one
`Overpass refused 521/522 ... (asked 4 times)`, durations 16s to 171s. The
retry is retrying, the budget is budgeting, and nothing gets through.

Two candidate fixes were measured rather than assumed, and both are dead.

### DEAD END 1: tiling the query smaller does not help

The theory was that a smaller area would answer fast enough to survive the
Cloudflare hop. Measured on Hudson's `shop` class, same minute:

| query | result |
|---|---|
| full bbox | 504 after 65s, then 502, then 502 |
| one quadrant — a QUARTER of the area, 39 elements | **200 after 52.5s** |

A quarter of the work took the same time. The latency is Overpass's QUEUE
WAIT, not query cost, so splitting the area buys nothing. Do not build tiling.

### DEAD END 2: nothing about our side can hold a 50-second request

Established 2026-12-07 and unchanged: Overpass is not behind Cloudflare, the
Worker answers its own 502 on a subrequest failure, so the 521/522 are
Cloudflare's for OUR hostname when the Worker does not finish. A query that
takes 34-70 seconds cannot be held open through that hop, and per the above it
cannot be made faster.

### THE ROAD THAT IS OPEN: pg_net CAN set the User-Agent

This was open in this file since 14 November — *"if pg_net can set a
User-Agent it is a simpler fallback than the Worker hop"* — with a probe that
never returned. Answered 2026-12-08:

```sql
select net.http_get(
  url := 'https://overpass-api.de/api/interpreter',
  params  := jsonb_build_object('data', '<the query>'),
  headers := jsonb_build_object('User-Agent', 'PhoenixExchange/1.0 (...)'),
  timeout_milliseconds := 180000);
```

Response row: **status 502, "This Overpass API server is currently at
capacity"**. Not 406. Overpass ACCEPTED the identification and refused only for
load — which is the whole question, because the edge runtime gets 406 for being
unidentified.

Two notes for whoever builds this. `net.http_post` refuses any content type but
`application/json`, so it cannot send Overpass a form body; `net.http_get` with
`params` works and lets pg_net do the URL encoding, which hand-encoding gets
wrong. And it is ASYNCHRONOUS: the call returns a request id and the answer
lands in `net._http_response` later, so there is no connection for Cloudflare
to drop and no 39-second ceiling.

### What that makes possible, and why it fits what is already built

The partial store added on 2026-12-07 already lets one tick do part of a town.
pg_net extends it naturally:

- a tick FIRES the classes it still needs and records the request ids
- the next tick READS `net._http_response` for those ids, stores the elements,
  and fires whatever is still missing
- nothing waits, so Overpass being busy costs a tick rather than a town

That removes the hop from the path entirely and makes the hourly clock the
patient backoff Overpass's own 502 asks for.

**NOT STARTED — it needs Eric's go-ahead.** It moves the fetch out of the edge
function and into Postgres, which is a change of shape rather than a patch, and
[[plan-the-architecture-before-building]] is his own rule about exactly this.
The Worker hop stays regardless for anything the browser needs; this is about
the ingest only.

**Until then the Exchange keeps failing hourly and saying so**, which is the
part that is already fixed: it is visible, named, and in the needs-you feed
rather than silent.


---

## A deleted quote still leaves a row that looks exactly like a quote

Found 2026-12-15, when Eric asked "why do i still see quotes i deleted?"

The quotes really were deleted. What he was looking at was the opportunity row
`quoteDeletion.ts` keeps on purpose — six of them, carrying `quoteDeletedAt`
from 12-13 and 12-14, each still showing the customer, the job title, and a
dollar figure. Six rows, three screens, nothing to tell them apart from a live
quote.

Two causes, both still live:

1. **The board prints `estimatedValue` when there is no quote.**
   `UnifiedProjectPipeline.tsx:1526`, `:1682`, `:1854`, `:2168` all read
   `quoteTotal(item.quote) ?? item.estimatedValue`, so a row whose quote was
   deleted still shows money — Wanda Atherton's read $7,577.60 and the kitchen
   row $77,401 with no quote behind either. **Fix: a row with `quoteDeletedAt`
   and no `quote` shows an em dash and a "quote deleted" chip.** Cosmetic, no
   data touched, not done.

2. **"Also remove the job" cannot stick while a work request survives.**
   The board merges `GET /work-requests` with the pipeline rows and synthesises
   a `quote-draft` row from any work request that is not in-progress or
   completed (`UnifiedProjectPipeline.tsx:782`). Delete the pipeline row and
   the work request rebuilds it on the next load — this is the other half of
   "they are deleting anf poping back in". **A real fix writes a closure onto
   the work request, which is a write to live customer data and NEEDS ERIC'S
   GO-AHEAD, tested off production first.** Not done.

### What was done instead, on Eric's instruction

2026-12-15, Eric: *"i want then all gone and anything with them. they were not
real"* — and, asked specifically about the money records attached, *delete all
of it*.

Purged from `kv_store_57095a78`: the 6 pipeline rows, 2 `wr:` records, 2
`archived_pipeline:` copies, 3 `quote_deleted:` tombstones, a
`quote_items_backup_`, 3 `job:` records, 2 conversations with their messages
and the `customer_convs:` pointer, 6 `quote-attachment:` records, invoice
INV-20261120-FEA241 ($10,149.90 draft, Jason Fiore), 3 `payment:` records
(including two REAL live-Stripe charges, `pi_3UhIsJEufRAAXCAl0sF14jnL` $5.15 and
`pi_3UhVxZEufRAAXCAl15ZHxB44` $5.45 — both still exist in Stripe), and 3
notification dedupe markers. `all_work_requests`, `wr_index` and `admin_alerts`
had their matching entries removed; everything else in those arrays was left
alone.

**Backed up first** to
`C:\Users\Erice\OneDrive\Documentos\blackphoenix-purge-backup-2026-12-15.json`
— outside the repo, key/value shaped, restorable by writing the pairs back.

**Deliberately left in place**, because none of it is a quote: Sherry
Ducharme's `portal_access:` account and her owner invite plus onboarding
progress ([[onboarding-state-belongs-to-the-account]]); three `email_log:`
entries recording mail actually sent to real addresses; the dated
`storage_backup:` snapshots and `data_backup_anonymous`.

### Done since

**The display half is fixed** (2026-12-15). `UnifiedProjectPipeline.tsx` now has
`quoteWasDeleted` and `boardValue`: a row carrying `quoteDeletedAt` with no
`quote` contributes nothing to the header total, the stage totals, the per-source
rollups or the value sort, and it carries a *quote deleted* chip on the row with
the deletion date in the detail panel instead of "Not quoted". A row that simply
has not been quoted yet still shows the customer's budget, which is the right
answer for it - the test is the deletion, not the missing quote.

### Still outstanding

**12 orphaned storage objects.** Jason Fiore's 6 JPEGs (~5.2 MB) under
`quote-attachments/wr-1794354679347/` in `make-3eae23a6-media`, plus 6 copies in
`media-backup`. The kv records that pointed at them are gone, so nothing in the
app can reach them, but the files remain: Postgres refuses a direct
`delete from storage.objects` ("Use the Storage API instead"), and the
attachment DELETE route at `quoteAttachments.ts:596` reads the kv record before
removing the file, so it can no longer find them either. Purging them needs
either a one-off call with the service key or a small admin purge-by-path route.
Eric's call.

**A one-off function is deployed and has not been run**:
`purge-orphan-attachments-20261215` on project plzsvzwwcdopnawtiwzm. It deletes
those twelve paths and nothing else - they are hardcoded, and it reads nothing
from the request. It needs one authenticated POST, which this session was not
permitted to make. Once it has run, delete the function; if the files are to
stay, delete the function anyway.

## The site logo lives in one browser, and two screens fight over it — 2026-12-20

Found while clearing `AUDIT.md`'s placeholder item *"`CompanyBrandingCenter` is
imported and rendered nowhere"*. It was. Mounting it is the obvious fix and it
is the wrong one — twice over.

### What the chain is

Four places decide which logo to show by reading `company_logo_variants` out of
**browser localStorage**:

- `App.tsx:192` and `App.tsx:1511` — the site header
- `src/app/components/branding/CompanyHeader.tsx:16`
- `src/app/components/portals/SubcontractorPortal.tsx:167`

Two components write that key:

- **`SimpleCompanyManager`** — mounted on the Owners Dashboard → Companies tab,
  so reachable today. Writes it in three places (`:300`, `:693`, `:764`), one of
  them on **every load**, derived from the companies table.
- **`MultiLogoManager`** — reachable only through `CompanyBrandingCenter`, which
  nothing rendered. Writes the same key (`:167`, `:184`, `:211`) from a
  different server store, the branding profile via `BrandingService`.

### Why the import was removed rather than the component mounted

Mounting it would have put two editors on one tab writing one value, where
simply reopening the Companies tab overwrites whatever the other just saved —
because `SimpleCompanyManager` rebuilds the key from the companies table on
load. That is a far worse bug than an unused import, and invisible.

So: the unused import is gone (an unused import is what made this look like a
missing feature), `CompanyBrandingCenter` and `MultiLogoManager` are left in
place and unreferenced, and `tests/logoEditorIsReachable.test.ts` holds the
state — one reachable editor, the duplicate unmounted, and both facts
explained.

**Deleting the two dead components is Eric's call.** They are real work, they
are not reachable, and nothing imports them. If they go, `BrandingService`
stays — `CompanyDocumentsManager`, `DataBackupRestore` and
`DatabaseMigrationTool` all use it.

### The real problem underneath — FIXED 2026-12-20

**The logo was in localStorage, so it was per-browser.** It is now served from
the companies table by `GET /public/branding`, and three readers ask for it:
the company selector, the navigation header, and `CompanyHeader` — which puts
it on invoices, contracts and quotes. localStorage is still used and is now a
cache rather than the source.

Verified in production: the endpoint returns Black Phoenix Builds with an
`https` storage URL and `#ea580c`, under
`Cache-Control: public, max-age=300, stale-while-revalidate=3600`, and the
deployed entry bundle `main-CR0d-3Ts-1797799770629.js` contains the call.

See `supabase/functions/server/publicBranding.ts` for which company is chosen
when there is more than one, and `tests/publicBranding.test.ts` for what holds
it. The two dead branding components above are still Eric's call.
