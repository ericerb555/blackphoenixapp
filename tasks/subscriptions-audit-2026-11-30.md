# Subscriptions and maintenance plans: what is actually there, and the order to fix it

Eric, 2026-11-30: *"let audit our subscriptions and maintenace plans. we need a
plan to fix it"*.

Measured against the live project on 2026-11-30, not read off the code. Every
number below is reproducible — the queries are named so the next person can
re-run them rather than trust this file.

**This is not a replacement for `plan-catalogue-unification.md` or
`subscription-entitlements-plan.md`.** Those hold the catalogue and entitlement
design and the decisions Eric has already made. This holds what the machinery is
doing TODAY and the defects that stop a real subscriber working. Where they
overlap, they are referenced, not restated.

---

## 1. The headline: this has sold once, to Eric, in September

| What | Live count | Where it came from |
|---|---|---|
| Real Stripe subscriptions | **1** | `feature_grant:ericerb555@proton.me` — vendor tier `stocked`, `sub_1UIHfnEufRAAXCAlF3nKpnSt`, `cus_VItSGTkRJGyvZa`, subscribed 2026-09-22, status `active` |
| `subscription:` records | 2 | both `status: "demo"`, no Stripe id, $79 and $199 |
| Maintenance plans | **0** | nothing has ever been created |
| `plan_invoice:` rows | 0 | no maintenance plan has ever been invoiced |
| Entitlement ledgers | 1 | `PLAN-HOURSTEST`, a test from September |
| Plan tiers | 6 | 3 vendor (Stripe prices attached), 3 content (retired into add-ons) |
| Plan add-ons | 24 | across six audiences |
| Trials | 0 | nothing has ever started one |

Re-measure with:

```sql
-- the only real subscription, if there is still one
select key, value->>'tierId', value->>'status', value->>'stripeSubscriptionId'
from kv_store_57095a78 where value::text ~ 'sub_[A-Za-z0-9]{10,}';
-- everything else
select split_part(key,':',1) prefix, count(*) from kv_store_57095a78
where key ~* '(subscri|maintenance|plan_|plan:|entitle|feature_grant)' group by 1;
```

A LIKE pattern will mislead you here: `like '%"sub_%'` matches `"subject"` and
`"submitted"`, because `_` is a single-character wildcard in LIKE. It returned
183 rows and none of them was a subscription. Use the regex.

**What that means for the plan.** None of these paths has been exercised by a
stranger paying money. Two incidents on 2026-11-29/30 were exactly that class of
bug in the quote flow — a deposit Stripe took and nothing recorded, and four
checkout events answered 200 and ignored — and both were found by reading a
record after the fact rather than by a test. The subscription paths have had less
traffic than the quote paths, not more.

### 1a. Eric's own subscription is still active, and it may still be charging

`sub_1UIHfnEufRAAXCAlF3nKpnSt` has been `active` since 2026-09-22 on the vendor
`stocked` tier, which is `priceCents: 4900`. The grant record does not say
whether it was opened against the live price (`price_1UIIbGEufRAAXCAljNR8RWIS`)
or the test one (`stripePriceIdTest`), and nothing in the store answers that.

**Check this first, in the Stripe dashboard, before anything else in this file.**
If it is live, it has been charging a real card roughly $49 a month for over two
months, and the processing fee on each of those is a real loss. It is also the
only end-to-end evidence the recurring path works at all, so cancel it
deliberately rather than by surprise — and note the id somewhere before you do.

### 1b. Which Stripe account bills what — and the store is not in this

Eric, 2026-11-30, correcting the first draft of this audit: *"the store has
nothing to do with the subscription the go through different stripe accounts"*.

Right, and the code honours it. Measured:

| Path | Mode | Account | Key |
|---|---|---|---|
| `/plan-checkout` | `subscription` | `services` | `STRIPE_SECRET_KEY` |
| `/maintenance-plans/:id/subscribe` | `subscription` | `services` | `STRIPE_SECRET_KEY` |
| `/subscriptions/checkout` | `payment` (D1) | `services` | `STRIPE_SECRET_KEY` |
| the store | `payment` | `tbpco_ecommerce` | `TBPCO_ECOMMERCE_STRIPE_SECRET_KEY` |

And the separation holds at the webhook, which is where it would otherwise leak:
`STRIPE_WEBHOOK_SECRET_SERVICES` and `STRIPE_WEBHOOK_SECRET_STORE` are separate
signing secrets and **both are configured** on the project, alongside
`STRIPE_WEBHOOK_SECRET_TEST`, `STRIPE_WEBHOOK_PATH_SECRET` and
`STRIPE_WEBHOOK_IP_ALLOWLIST`. The store's events are claimed by
`metadata.store_checkout_id` and forwarded to `/store/webhook`; nothing on that
branch reads or writes a plan, a subscription or an entitlement.

**What that means for this file.** Nothing in it is a store problem and no store
fix will fix any of it. Where "store" appears below it means the KV store, except
one factual note that store ORDERS are among the only things in this codebase
with a cancel route — which is the contrast that makes D3 worth reading.

**One latent thing on the account seam.** `CompanyPaymentRouting` offers
`STRIPE_SECRET_KEY_2` as "Account 2", and that secret is not set on the project.
No company record carries a `stripeKeyEnv` today, so nothing is routed to it and
`stripe-connect.ts` falls back to the default key and validates against a known
list. But routing a company there before setting the secret would leave that
company unable to take a payment, with the screen showing it as configured.

---

## 2. The defects, worst first

### D1 — `/subscriptions/checkout` bills ONCE and tells the record it will renew — **THE LIE IS FIXED 2026-12-01; THE PLAN IS STILL UNPRICED**

**Severity: a customer pays for a subscription they do not have.**

`index.tsx` says it plainly, and the comment is the finding:

> `/subscriptions/checkout` charges a one-off amount from the
> `PORTAL_UPGRADE_PRICES` table and writes a `subscription:` record. It runs
> `mode: 'payment'`, so it bills ONCE. The `renewalDate` it stores and the
> `autoRenew: true` it sets are not acted on by anything — nothing renews them.

And this is what the customer-facing screens call:

| Screen | Route it posts to |
|---|---|
| `CustomerPortalView` | `/subscriptions/checkout`, `{plan:'premium', amount:49}` |
| `PortalUpgradeModal` | `/subscriptions/checkout`, posted `amount` |
| `PortalSettings` | `/plan-checkout` for a catalogue plan, `/subscriptions/checkout` otherwise |
| `PortalTrialBanner`, `PlanTierAdmin` | `/plan-checkout` — correct |

So a customer who upgrades from the customer portal pays $49 once, gets a record
that says `autoRenew: true` with a `renewalDate`, and is never billed again.
Nobody is told, and the record reads as a healthy subscription on every screen
that lists it. The reverse failure is worse than the obvious one: if somebody
later wires a renewal job to those records, it starts billing cards that were
charged once, months ago, with no mandate.

**The fix.** Point `CustomerPortalView` and `PortalUpgradeModal` at
`/plan-checkout` against a real catalogue tier, the way `PortalSettings` already
does for catalogue plans, and make `/subscriptions/checkout` refuse anything it
cannot bill recurringly rather than falling back to a one-off. Where a genuine
one-off sale is wanted, it must not write a `subscription:` record or an
`autoRenew` field — call it what it is.

**Blocked on:** a customer-audience tier with a Stripe price (see D4). The
customer portal's `premium` at $49 is not in the catalogue today.

**Done 2026-12-01 — everything that did not need the price decision.** The
defect was never only "the plan is unpriced"; it was that the platform charged
for it anyway and wrote a record saying it would renew. That half is closed:

- **The $49 plan is refused.** The route defaulted `plan` to `'premium'` and
  `amount` to `49` and had an `if` permitting exactly that pair — a price in
  no catalogue and no price map. It now requires a `type` and a price that
  matches PORTAL_UPGRADE_PRICES, and says *"nothing has been charged"* when it
  refuses.
- **A real subscription cannot be sold here.** If the catalogue holds a
  purchasable tier under the posted name, the route answers 409 and names
  `/plan-checkout`. One route billing once while another bills monthly for the
  same product is how a customer ends up paying twice.
- **The record says what it is:** `oneOff: true`, `recurs: false`,
  `autoRenew: false`, `renewsHow` in plain words, and `coversUntil` where
  `renewalDate` used to be — what a payment covers is a fact; when we would
  charge again was not. This also disarms the reverse failure: a renewal job
  wired to these records can no longer find a row claiming a mandate.
- **The customer portal asks what is for sale** (`/me/upgrade-options`), takes
  only a `source: 'catalogue'` tier, and buys it through `/plan-checkout`.
  With nothing purchasable the card reads *"Not on sale yet — ask the
  office"* and the button is disabled.
- **Four untrue claims came off the selection modal:** "$49/month" (it did not
  recur), "Save 20% with annual billing" (there is no annual option),
  "14-day free trial" and "No credit card required" (there is no trial and a
  card was taken at once).
- **PortalUpgradeModal now says at the point of sale** that its hardcoded
  ladders are single payments covering one period, not a subscription. That
  notice is removed by D4, not by another edit to the copy.

**What is still open, and it is one decision:** is there a customer plan, at
what price? Until a customer-audience tier exists with a recurring Stripe
price, the portal's paid card stays switched off — which is the honest state,
not a regression. `tests/oneOffIsNotASubscription.test.ts` holds all of the
above.

### D2 — two stores disagree about who is subscribed — **FIXED 2026-12-01**

**Severity: every screen can be right and still disagree.**

- `/plan-checkout` → the webhook writes **`feature_grant:{email}`** with
  `tierId`, `portalType`, `stripeSubscriptionId`, `status`.
- `/subscriptions/checkout` → writes **`subscription:{id}`** with
  `renewalDate`, `autoRenew`, hours fields.

`GET /subscriptions` reads the second. Entitlements and the feature gates read
the first. So the one real subscriber in the system (Eric) does not appear in the
subscriptions list at all, and the two demo rows that do appear have no Stripe
anything behind them.

**The fix.** One of them is the record of truth and the other is a projection of
it. `feature_grant:` is the one Stripe actually drives, so it should be the
truth; `subscription:` becomes either a view over it or a store for genuine
one-off sales under a different name. Either way `GET /subscriptions` has to read
whichever one is truth, and the hours fields need to live wherever renewal can
reach them.

**Fixed 2026-12-01.** `GET /subscriptions` is now a view over BOTH stores, and
every row says which it came from: `stripe` (billed, and the record access is
decided from), `trial` (granted by hand, no card, it simply ends), `granted`
(access somebody gave) or `one-off` (a single payment covering one period —
what D1 stopped calling a subscription).

The legacy records were projected rather than migrated, deliberately. Moving
them into `feature_grant:` would make them look like subscriptions, which is
the mistake D1 just undid; deleting them would lose sales. So they stay where
they are and the view says what each one is. `subscriptionsView.ts` is pure;
the KV reads stay in the route.

**What this changed on the screen, which is where the fault was visible:**

- Eric's subscription — the only real one on the platform — appears on the
  subscriptions list for the first time, with the tier name and price read from
  `plan_tier:`.
- The ten hand-placed trials appear too, labelled as trials. A trial read as a
  subscriber is how a customer base gets over-reported.
- The two demo rows are labelled "Demo record, not a sale".
- **Only billed rows count as revenue.** The hub summed every row, which counted
  trials, grants and a single payment recorded months ago. It now sums live
  Stripe rows only.
- **An unknown price is no longer reported as free.** `normalizeSubscription`
  coerced a missing amount to 0; a Stripe row whose tier cannot be found now
  carries `null`, the row prints "price not recorded", and
  `monthlyRecurring` refuses to state a total at all when one live price is
  missing — a total that is quietly short is worse than no total.

`tests/subscriptionsView.test.ts` holds it, with the live record shapes as
fixtures.

### D3 — nothing can be cancelled, by anyone, from anywhere — **FIXED 2026-11-30**

**Severity: the thing a subscriber is most likely to ask for.**

There is no `cancel_at_period_end` anywhere in the server, and no cancel route
for a plan subscription — the only cancel routes in the codebase are for store
orders and a tenant's autopay. A subscriber's only control is `autoRenew` on a
`subscription:` record (`PATCH /subscriptions/:id` allows the owner exactly that
one field), and nothing acts on it.

So today cancelling means Eric opening the Stripe dashboard. The customer has no
way to stop a charge, which is the complaint that becomes a chargeback, and a
chargeback on a subscription is the one Stripe is least forgiving about.

And there was a settings screen for the feature that did not exist — see D7,
which is the part of this that is still open.

**WHAT SHIPPED, 2026-11-30.**

`POST /plan/cancel` and `POST /plan/resume`, with the state on `/my-plan` and the
control in `SubscriptionAddOnsPanel`, which is the panel a subscriber already
sees their plan and add-ons on.

- **At the period end**, never on the spot. Taking the month's money and
  withdrawing the service the same day is the complaint the route exists to
  prevent, so Stripe is told `cancel_at_period_end` and no refund arithmetic is
  invented here. `stripeDelete` is deliberately not used.
- **The subscription comes off the caller's own grant**, never the body — the
  rule `plan-add-on` beside it states. A posted email is honoured only behind
  `isAdminRequest`, so the office can cancel for somebody who rings up, which is
  the ordinary case and refusing it would send them to their bank instead.
- **Stripe stays the truth.** The route records the request and the end date
  Stripe gave; the existing `customer.subscription.updated` and `.deleted`
  handlers write the status when it actually lapses. Writing "cancelled" locally
  would be this server's opinion of somebody else's billing system.
- **Resume**, because somebody who cancels in October and stays in November
  would otherwise have to be re-sold and re-checked-out, losing the subscription
  Stripe was still holding open. It can only clear a pending cancellation; a
  subscription that has ended is a new checkout at whatever the price is now.
- **It finds the subscription in either mode.** The grant never recorded whether
  it was opened live or in test, and the one subscription on this project is from
  September — so `subscriptionWithKey` tries, falls back on "no such
  subscription", and writes `stripeMode` down so nothing guesses twice. Running
  the cancel on Eric's own plan is now also how section 1a gets its answer.
- **Idempotent.** A second cancel answers what is already true rather than
  posting again. The button is offered only where `canCancel` is true, so a
  trial or a hand-placed grant never shows one that would fail on press.

11 tests in `tests/planCancellation.test.ts` hold each of those.

### D4 — half the catalogue cannot be bought, and the UI advertises all of it

6 tiers exist. The 3 vendor ones carry live and test Stripe prices. The 3 content
ones are `active: false` and superseded — their own records say so, at length,
and they became `plan_addon:{audience}:content-*` across six audiences. That part
is correct and deliberate.

What is not: there is no tier for the **customer** audience at all, while
`CustomerPortalView` offers "premium" at $49, and the client still carries ten
ladders in `config/subscriptionPlans.ts` plus a separate `PORTAL_UPGRADE_PRICES`
table on the server — `plan-catalogue-unification.md` counted seven places that
name a plan and carry its own price, and U3 onward of that plan is unstarted.

**The fix is the one already written.** Do not re-design it here: finish U3+ of
`plan-catalogue-unification.md`, starting with the customer audience, because D1
cannot be closed without a real customer tier to point at.

### D5 — renewal and rollover only move when somebody opens a screen

`/subscriptions/:id/renew` is admin-only and takes `paid: true` as an assertion
from the caller — it does not ask Stripe. `/subscriptions/process-rollovers` is
called from `src/app/lib/supabase-data.ts`, meaning hours roll over when a page
loads, not when a month ends. There is no cron for either; the three registered
ticks are `/autopilot/cron-tick`, `/exchange/cron-tick` and `/store/cron-tick`.

For the one real subscription this does not matter — Stripe renews it and the
webhook writes the grant. For the maintenance plans, whose whole value is
"included hours each month", it does: nothing grants the next month's hours on a
clock.

**The fix.** A `/plans/cron-tick` on the same pattern as the three that exist,
doing the period rollover and the entitlement grant, and `/subscriptions/:id/renew`
either verifying with Stripe or being deleted. The honest version is to delete it:
Stripe renews subscriptions, and a hand-triggered renewal on a record nothing
bills is how D1 becomes a double charge.

### D6 — an orphan webhook route, which is how D1-class bugs get written — **FIXED 2026-12-01**

`POST /maintenance-plans/webhook` exists in `index.tsx` and **nothing forwards to
it**. The real handler is `handlePlanEvent` in the `stripe-webhooks` function,
which claims events by `metadata.plan_id` — and the maintenance subscribe route
does stamp `metadata[plan_id]`, so maintenance billing is wired correctly through
the other path.

The orphan is a trap rather than a live fault: the next person reading it will
believe maintenance events arrive there. Two separate bugs on 2026-11-29/30 were
exactly this shape — an endpoint that looked like the receiver and was not.
Delete it, or make it the receiver and delete the branch in `handlePlanEvent`.

**Fixed 2026-12-01 — and it was not only a trap.** Read against the live
handler before deleting, the dead route turned out to carry **two behaviours
`handlePlanEvent` did not have**:

- `invoice.payment_failed` — stamp `pastDueSince` on `feature_grant:{email}`
- `invoice.payment_succeeded` — clear it

That field is what `accountStanding.ts` measures the fifteen-day portal freeze
from, read by exact key on every request. `handlePortalPlanEvent` does this for
portal tier subscriptions, but it only claims events carrying `bp_tier_id`, and
a maintenance subscription carries `plan_id` — so maintenance events land in
`handlePlanEvent`, which never touched the grant.

In production that meant **a maintenance customer whose card failed was never
frozen, and one who paid their way out of arrears was never let back out.** No
customer has hit it, because no maintenance plan has ever been sold (see §1), so
nothing needs correcting in the data.

Both behaviours now live in `mirrorPlanArrears` in `stripe-webhooks/index.ts`,
called from the two branches that need them. Only an EXISTING grant is updated:
a maintenance customer may hold no portal entitlement at all, and inventing a
grant row carrying nothing but a debt would put a record every limit and cohort
query reads into the ledger for somebody who never bought access. The arrears
date is stamped once rather than on each retry, for the same reason the
subscription branch gives — restamping would push the freeze deadline back for
ever.

The route is gone, and the spot where it stood says where the real receiver is.
A silent deletion invites somebody to add it back.
`tests/planArrearsReachTheAccount.test.ts` holds both halves.

### D7 — the subscription settings screen saves to one browser and nothing reads it — **FIXED 2026-12-01**

**Severity: it reports success for work it did not do.**

Found while fixing D3, and bigger than the cancellation corner of it.
`SubscriptionHubSettings` is a ~900-line settings screen whose `handleSave` does
`localStorage.setItem('subscription_hub_settings', ...)` and then shows
**"Settings saved successfully!"**. Nothing on the server reads that key. So
every toggle on it — dunning, proration, trial length, grace periods, the four
cancellation-policy ones — is saved to the browser of whoever pressed the
button, invisible to the server, and gone on another device.

The first draft of this audit said those four "do not even persist". That was
wrong in a way worth correcting: they persist to `localStorage`, which is worse,
because it survives a reload and therefore looks like it worked.

**The fix is a decision before it is code.** Either the screen governs something
— which means a server-side settings record, and each toggle wired to the code
that would honour it — or it comes off the hub until it does. What it must not
keep doing is answering "saved successfully" to an administrator setting billing
policy.

**One of those four should not be wired at all:** `allow_cancellations` set to
false would mean a subscriber who cannot stop paying us, which is the chargeback
generator D3 was fixed to avoid. If that toggle stays, it should govern whether
the office is prompted for a reason — not whether the button exists.

**Fixed 2026-12-01.** The decision above was taken the honest way round: the
screen now governs what it can, and SAYS what it cannot.

- **Stored on the server.** `GET`/`PUT /subscription-settings`, administrator
  only both ways, validated on the way in — `subscriptionSettings.ts`. The
  browser copy is not read at all any more; a cached value winning over the
  saved one is the same fault wearing a different hat.
- **One field is genuinely in force:** `billing.grace_period_days`, which is the
  window `accountStanding.ts` measures the portal freeze from. `standingFor`
  passes it in; the module stays pure, and a settings record that fails to load
  falls back to the running policy rather than locking anybody out. Cached for a
  minute, because that read is on every authenticated request.
- **Every other field carries a status**, from a list that lives beside the code
  rather than in the component, and the screen prints it per section: *"1 setting
  on this page is read by the platform"*, and *"the other 5 are recorded, not in
  force"*. Recording them is deliberate — they are the specification Eric has
  already expressed, and when the code behind one lands it should find the
  intended value waiting rather than a default somebody guessed.
- **`allow_cancellations` is recorded and deliberately never enforced**, with the
  chargeback reasoning written into `DELIBERATELY_NOT_WIRED` beside it. A test
  asserts the cancel route does not consult it.
- **The save message now reports what was done**, counted on the server, not
  "Settings saved successfully!". The `alert()` calls are gone with it.

**The defaults were the dangerous part, and were wrong.** The screen offered a
3-day grace period while the freeze enforced 15 — "Eric's number, not a
default". An administrator who opened that screen and pressed save with the box
untouched would have cut the window from fifteen days to three without
intending anything. Defaults now mirror the running code, and
`tests/subscriptionSettings.test.ts` asserts that equality directly so it
cannot drift. The invented `company_name: 'My Company'` and
`support_email: 'support@company.com'` are gone for the same reason the seed
employees were.

---

## 3. What is actually fine, so nobody "fixes" it

- **`/plan-checkout` is correct.** It bills a real recurring Stripe price from
  the catalogue, in the mode the server's own key implies, and refuses a tier
  with no price object rather than inventing an amount. Nothing in it trusts a
  figure from the browser.
- **Maintenance billing creation is correct.** `/maintenance-plans/:id/subscribe`
  mints or reuses a Stripe price, opens `mode: 'subscription'`, refuses a plan
  with no price, and refuses to open a second subscription when one is active.
- **The webhook claims events by the metadata each flow stamps**, not by event
  type, and verifies the session against a stored expectation before granting.
  That is the right shape and it is why adding the junk deposit to it was three
  lines.
- **The content tiers being retired into add-ons was right** and is documented on
  the records themselves. Do not reactivate them.

---

## 4. The order

1. **Check `sub_1UIHfnEufRAAXCAlF3nKpnSt` in Stripe** — live or test, and decide
   whether to cancel it. Five minutes, and it is real money.
2. ~~**D3, cancellation.**~~ **Done 2026-11-30** — and running it once on Eric's
   own subscription answers step 1 as a side effect, because the route records
   which Stripe mode the subscription was in.
3. ~~**D6, the orphan route.**~~ **Done 2026-12-01** — and reading it before
   deleting it found two behaviours the live handler was missing, which is the
   argument for never deleting dead code unread.
4. **D4 for the customer audience only** — one tier, one Stripe price — because
   D1 cannot be closed without it. The rest of U3+ can follow at its own pace.
5. ~~**D1**, once there is a tier to point at: move the two customer-facing screens
   onto `/plan-checkout` and make the one-off route stop calling itself a
   subscription.~~ **Half done 2026-12-01**: the route no longer calls itself a
   subscription, the fabricated $49 sale is refused, and the customer portal now
   buys through `/plan-checkout` when there is something to buy. It shows "not
   on sale yet" until step 4 gives it a tier.
6. ~~**D2**, one record of truth, once D1 has stopped writing to two of them.~~
   **Done 2026-12-01**, directly after D1 for exactly that reason.
7. **D5**, the cron, last — it only pays off when there are plans with hours to
   roll over, and there are none today.

~~**D7, the settings screen.**~~ **Done 2026-12-01**, out of order because it
needed no decision from anybody once it was split in two: store the settings
properly, and say which of them the platform reads. It is listed after D5 only
because it was found while fixing D3.

## 5. What Eric has to decide

- **Is there a customer-audience plan at all, and at what price?** The portal
  offers $49/mo "premium" today against no catalogue entry. Either it becomes a
  real tier at a price he sets, or that button comes off the portal.
- **Do maintenance plans get sold before or after the subscription plumbing is
  fixed?** They share the webhook and the entitlement ledger, and nothing has
  ever been sold on either. Selling one maintenance plan to a real customer is
  the fastest way to find out what else is missing — but it should be a customer
  who will forgive a phone call, not a stranger.
