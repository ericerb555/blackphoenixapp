# A portal for every paying customer, without putting a form in front of the money

Eric, 2026-12-01: *"so when we send a request for a new customer they will need
to create a portal then pay or when they are filling out the payment details it
creating an account at the same time? lets plan"*.

Written before any of it is built, so the shape can be argued about on paper.

---

## 1. The answer to the question as asked: neither of those two

**"Create a portal, then pay"** is the version that costs you payments. Every
step before money moves loses some of it, and this one asks a stranger to invent
a password for a company they have not paid yet. It is also the opposite of what
the quote link was built for — `index.tsx` says so where the token-pay route is
defined: *"The whole premise of a quote link is a customer who has never signed
in."* Michael's $17,000 deposit went through that route on a phone.

**"Create the account while they fill in payment details"** cannot be done, and
should not be. The card form is Stripe Checkout, hosted on Stripe's domain — we
never see those keystrokes, which is exactly why PCI scope stays off this
codebase. There is no field of ours on that page to collect a password into.

**What works is the third option: they pay, and the portal is waiting for them
afterwards.** No step before the money, no password invented under pressure, and
the account is created from details we already hold by then — because to send
them a payment request at all we needed their email.

---

## 2. It is mostly assembly, not building

Everything the flow needs exists and is in use for vendor and subcontractor
invites. The work is pointing it at a paying customer.

| Piece | Where | What it already does |
|---|---|---|
| `ensureAuthUser` | `portalInvite.ts` | creates the auth user if there is not one, with metadata |
| `generateInviteActionLink` | `portalInvite.ts` | invite → magiclink → recovery, falling back to a direct onboarding URL |
| `deliverPortalInvite` | `portalInvite.ts` | the whole delivery: email, SMS, QR, per-portal template |
| `customer` portal type | `portal-invite-email.ts` | already labelled, with the blurb *"Track your projects, approve quotes, and shop the store in one place."* |
| the claim-by-verified-email pattern | `auth.tsx` | junk estimates already attach to an account the moment an address is proved |
| `/payments/confirm` | `index.tsx` | the one place a payment settles, alerts the office and sends the receipt |

So the invite has one natural home: **the settlement**. It is already the moment
we know the money is real, already raises the alert, already sends the receipt.
One more thing on that path, and nothing new to schedule.

---

## 3. The flow

```
quote link sent  ──▶  customer pays on Stripe (no account, as today)
                           │
                           ▼
                  /payments/confirm settles it
                  (webhook, browser return, or the reconcile tick)
                           │
          ┌────────────────┼─────────────────────┐
          ▼                ▼                     ▼
   receipt email    office alert         NEW: portal invite
   (exists)          (exists)            • ensureAuthUser(email)
                                         • claim their records
                                         • one-click link, emailed
                                         • link also shown in the office
```

On arrival they land in the customer portal with the job already in it: the
quote, the deposit they just paid, the balance, the schedule, the work request.
Nothing to fill in, because nothing needed filling in.

---

## 4. The rule that must not bend: claim on a VERIFIED address only

A record attaches to an account when the account's email is **proved**, never
because somebody typed an address into a form. This flow is safe by
construction — the email came off the quote *we* addressed, and Supabase proves
it when they click the link — but the rule has to be written down because the
obvious shortcut breaks it.

The junk estimator already states it, and it is the same reasoning:
`confirm-anonymous` deliberately refuses to write a typed address to
`customerEmail`, *"because an unverified one would let anybody claim somebody
else's estimate by typing their email"*. Whatever claims records here must wait
for the click, not the payment.

**What gets claimed:** quotes, payments, invoices and work requests whose
`customerEmail` / `clientEmail` / `client_email` matches the verified address.
The matcher exists: `ownsFinancialRecord` reads all of those field spellings,
which is what the portal already filters on.

---

## 5. The cases that decide whether this is finished or merely built

| Case | What should happen |
|---|---|
| **Already has an account** (Michael) | no invite, nothing created. His records already match by email; a second invite reads as a phishing attempt. Check first, always. |
| **Pays twice** | one invite, ever. Keyed on the email, with a `portalInvitedAt` stamp so a retry or a second draw does not re-send. |
| **No email on the record** | cannot be invited, and that is the real gap — two draft quotes worth $15,292.78 and $13,643.09 have no email, phone or customer id at all. Flagged in the editor rather than silently skipped. |
| **Email bounces or the domain is unverified** | the office must still be able to hand the link over. Every send here shows the link on screen too — the lesson from *"A failed send left the deposit link on the clipboard and nowhere else"*. |
| **Pays from a different address than the quote** | the quote's address is the one invited, because that is the one we addressed. Stripe's receipt email can differ; it is not proof of anything about our records. |
| **Office takes a cash or cheque deposit** | no Stripe settlement, so no invite fires. A staff "invite to portal" button covers it, and the same button covers a bounce. |
| **Two emails, one person** | out of scope. Merging customers is its own job; this flow must not guess that two addresses are one human. |

---

## 6. The stages

**S1 — invite on settlement.** In `/payments/confirm`, after the receipt: if the
payer has no auth user, `ensureAuthUser` + `deliverPortalInvite` for portal type
`customer`, stamped so it happens once. Returns the link so the office alert can
carry it. *Small — the pieces exist.*

**S2 — claim on first sign-in.** Extend the `auth.tsx` verified-email claim
beyond junk estimates: on a verified address, attach matching quotes, payments,
invoices and work requests. Idempotent, and it never overwrites an owner that is
already set. *Small to medium.*

**S3 — the arrival screen.** Make sure the customer portal's first view holds
the job: quote, deposit paid, balance due, schedule, work request. Most of this
is already rendered; the test is a fresh account seeing a complete picture with
no empty panels. *Medium, mostly checking.*

**S4 — the no-email gap.** Flag a quote with no contact in the editor, and
require one at the point of sending a link or requesting a deposit rather than
at save. (Eric's choice from the previous thread: flag, don't block.) *Small.*

**S5 — a staff "invite to portal" button.** For cash deposits, bounces, and the
customers who already exist unclaimed — Swatherton's assigned work request, and
Denise's three payments and approved quote. *Small.*

**Order matters:** S1 before S2 is wrong. S2 first means an invited customer's
first sign-in finds their records already attached; the other way round they
arrive to an empty portal and we have taught them it is useless.

So: **S2, S1, S4, S5, S3.**

---

## 7. What Eric has to decide

1. **Which payments trigger an invite?** Any settled payment, or only a deposit?
   Recommendation: any. The second payment of a job is as good a moment as the
   first, and the stamp stops repeats.
2. **Does an approved-but-unpaid quote also invite?** Somebody who signs and
   then pays next week has still committed. Recommendation: yes, on signature —
   same mechanism, same once-only stamp.
3. **Invite link, or magic link?** An invite makes them set a password (they can
   come back whenever); a magic link logs them straight in but expires.
   Recommendation: invite, with `generateInviteActionLink`'s existing fallback
   chain behind it.
4. **SMS as well as email, once carrier approval lands?** `deliverPortalInvite`
   already supports it. Most of these customers leave a phone and read a text
   sooner than an email.
