# PLAN — a payment request reaches the customer's portal

Eric, 2026-12-15: *"when i request a payment can you please add a notification
in the customer portal as well with a link to pay?"*

## What is already there

**The request itself works.** `POST /quotes/:id/request-payment` prices the
draw through `quoteDrawPrice`, mints a share token, builds
`${APP_URL}/customer-quote-approval?token=…` and sends it by email and SMS,
reporting each channel separately. The link Eric wants in the portal is a link
this route already makes.

**The portal already renders notices.** `CustomerPortalView` has
`activeNotices`, a dismiss handler and six styles — info, warning, success,
alert, maintenance, announcement — on the dashboard tab.

**And nothing fills them.** They come from `DEFAULT_NOTICES`, a module
constant holding one row: *"Welcome! Submit a work request to get started."*
Dismissing is local state, so a notice comes back on the next load. A surface
built and never wired, which is the pattern CLAUDE.md is about.

So this is: write a notice when the payment is asked for, serve the signed-in
customer their own, and render them where the welcome row already draws.

## 1. The notice itself

- [ ] 1a. `customer_notice:<email>:<id>` — keyed by the customer's own address
      lowercased, because that is what the portal authenticates as and what
      `ownsFinancialRecord` already matches on. Carries `type`, `title`,
      `message`, `link`, `amount`, `quoteId`, `createdAt`, `dismissedAt`.
- [ ] 1b. `portalNotices.ts` — building and ordering them, pure, so the shape
      is tested rather than asserted by eye.

## 2. Written when the payment is requested

- [ ] 2a. `POST /quotes/:id/request-payment` writes the notice alongside the
      email and the SMS, reported as a third channel in the same reply shape
      the other two use.
- [ ] 2b. It writes the SAME link the email carries — not a second token. Two
      tokens for one request is two things to revoke and one of them forgotten.
- [ ] 2c. A failure to write the notice must not fail the request. The money
      ask has already gone out by email; telling Eric it failed would be a lie
      about the thing that matters.

## 3. Served to its owner, and nobody else

- [ ] 3a. `GET /portal/notices` returns the notices belonging to the TOKEN'S
      OWN email. No id or email parameter: a route that takes whose notices to
      fetch is a route that hands one customer another's.
- [ ] 3b. `POST /portal/notices/:id/dismiss` — scoped the same way, and it
      persists, so a dismissed notice stays dismissed. Today's dismissal is
      local state and comes back on reload.

## 4. On the screen

- [ ] 4a. The portal fetches on load and renders server notices where
      `DEFAULT_NOTICES` draws today; the welcome row stays as the fallback for
      somebody with nothing waiting.
- [ ] 4b. A notice carrying a link renders a **Pay now** button, not a bare
      URL. The amount is in the title, because "a payment is due" without a
      figure makes somebody open a link to find out.
- [ ] 4c. Dismiss calls the route, so it sticks.

## 5. Tests

- [ ] 5a. The notice carries the same link and amount the email was sent with.
- [ ] 5b. One customer cannot read or dismiss another's — asserted on the
      route reading the actor's email rather than a parameter.
- [ ] 5c. A notice write that throws does not fail the payment request.
- [ ] 5d. Dismissal persists.

## Not in this

- No new token, no second payment path: the portal link is the quote link that
  already exists, and paying still goes through the route it always did.
- No change to the email or the SMS.
- No notices for anything other than a payment request yet. The store is
  general; filling it for quotes, appointments and receipts is its own change
  and wants Eric's say-so on what is worth interrupting somebody for.

## Review

_(to be filled in when the items are done)_
