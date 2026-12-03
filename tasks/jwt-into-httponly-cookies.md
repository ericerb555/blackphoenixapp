# Moving the session out of localStorage and into HttpOnly cookies

Eric, 2026-11-30: *"refactor the authentication flow so it stores the jwt in a
secure http-only samesite cookies instead of local storeage"*, then *"set token
experation short and implement refresh token"*, then *"implent shortterm access
token with a secure refresh token rotation the issues a new pair on each
refresh"*, then *"add tcken revication ... invalidates all exsisting tokens when
the user security state changes"*.

He chose **harden now, migrate deliberately**. This is the deliberate part.

---

## Already done, 2026-11-30

Do not redo these.

| ask | state |
|---|---|
| refresh token rotation, new pair each refresh | **already native.** Measured: 1,918 refresh tokens / 673 sessions, 1,245 revoked, every revoked one carrying its parent. Supabase also does reuse detection — replaying a revoked token revokes the family |
| revoke all tokens on a security change | **built.** `tokenRevocation.ts`, a per-user cutoff in `app_metadata` compared against each token's `iat`, wired into `intakeActor`, `verifiedActor`, `isStaffRequest`, `isAdminRequest`; `POST /auth/revoke-tokens` |
| credentials out of browser storage | **a Facebook Page token was in localStorage** and in a URL query string. Fixed |
| short access token expiry | **Eric's to set**: Authentication → Sessions → Access token (JWT) expiry → `900`. Not reachable from the API available here |

---

## Why this is feasible here, and what makes it so

Two facts that most apps do not have:

**1. The API is a subdomain of the site.**

    site   theblackphoenixcompany.com
    API    api.theblackphoenixcompany.com

Same registrable domain, so a cookie with `Domain=.theblackphoenixcompany.com`
is sent to both, and `SameSite=Lax` is satisfied — this is *same-site*, not
cross-site. On a `*.supabase.co` API none of this would work at all.

**2. There is already a Worker in the path.**

`cloudflare/origin-proxy.js` fronts `api.theblackphoenixcompany.com`. It does
not forward the original request — it builds a **new** one to the Supabase
origin and stamps an origin-lock header from an encrypted binding.

That is the whole lever. A Worker that can add a header can read a cookie and
add `Authorization: Bearer` from it. Which means:

- **the edge functions need no changes.** They keep seeing a normal bearer
  token, and every existing guard — `intakeActor`, `verifiedActor`, the
  revocation cutoff, the tier middleware — works untouched.
- **the 306 `auth.getSession()` call sites do not need rewriting to cookies.**
  They stop attaching a header, which is a deletion, not a redesign.

---

## What this does and does not buy

**Buys:** an XSS payload can no longer read the token and send it somewhere. A
stolen token is the worst outcome of an XSS, because it survives the page being
closed and can be used from anywhere.

**Does not buy:** immunity to XSS. With script execution in the page, an
attacker simply makes authenticated calls *from* the page; the cookie goes
along automatically. HttpOnly raises the cost of an attack and shortens its
reach. It does not remove the class.

**Costs — and this is the part to decide with eyes open:** a bearer header in
JavaScript is immune to CSRF. **A cookie is not.** Moving to cookies means
every state-changing route — including the payment routes — needs CSRF
protection it does not need today. `SameSite=Lax` covers most of it (it is not
sent on cross-site POST), but "most" is not a security property, so Stage 4
exists.

---

## Measured scope

    auth.getSession() call sites, attaching a bearer header     306
    direct PostgREST calls (supabase.from)                       31
    direct storage calls (supabase.storage)                       7
    realtime subscriptions                                        0   ← helps

The 38 direct calls are the real work: `supabase-js` signs them with a token it
reads from storage. With the token in an HttpOnly cookie it has no token, so
those calls must go through the API — where the Worker attaches the bearer.

Zero realtime subscriptions is a gift. Realtime authenticates over a WebSocket
with a token from JS and would have needed its own answer.

---

## The stages

Each one ships on its own and is revertible on its own. **Nothing in stages 1–3
changes how the app authenticates** — the new path is built and proven beside
the working one.

### Stage 1 — the cookie endpoints, behind a flag

Three routes on the API (edge function, not the Worker — they need the service
key and the Supabase auth client):

    POST /auth/session        credentials → Supabase token grant → Set-Cookie ×2
    POST /auth/session/refresh refresh cookie → new pair → Set-Cookie ×2
    DELETE /auth/session       clear both, and revoke the refresh token

Cookie attributes, all three:

    HttpOnly; Secure; SameSite=Lax; Domain=.theblackphoenixcompany.com; Path=/

Two cookies, not one: the access token on `Path=/` and the refresh token on
`Path=/auth/session` so it is only ever sent to the endpoint that needs it. A
refresh token travelling on every API call is a long-lived credential exposed
far more often than it needs to be.

`SameSite=Lax` not `Strict`: Strict would drop the cookie on a link click from
an email — which is how customers arrive at quote links and payment returns.

**Verification:** `curl -i` the login route and read the `Set-Cookie` headers.
Nothing else in the app touches these yet.

### Stage 2 — the Worker translates cookie → bearer

In `origin-proxy.js`, before the forward:

- if the request has no `Authorization` header **and** has the access cookie,
  set `Authorization: Bearer <cookie>`
- if it already has an `Authorization` header, leave it alone

That second rule is what makes this stage safe: the app still sends its own
header, so behaviour is identical until Stage 3 removes it.

Keep the Worker's existing rules — no caching, no logging. **The cookie must
never be logged**, and the file's own note about `console.log` being a
retention decision applies with more force now.

**Verification:** a request with only a cookie reaches an authenticated route
and is answered. A request with both is unaffected.

### Stage 3 — the app stops holding a session

The big one, and mechanical rather than clever:

1. `supabase.ts`: drop `storage: window.localStorage`, `persistSession`,
   `autoRefreshToken`, `detectSessionInUrl`. The browser client keeps only the
   anon key, for nothing authenticated.
2. Replace `auth.getSession()` at 306 sites. Most only want "am I signed in"
   and the token — both become: ask the API. One `useSession()` hook over
   `GET /auth/session` (returns the user or 401), and `fetch` with
   `credentials: 'include'` and no Authorization header.
3. Move the 38 direct PostgREST/storage calls behind API routes. **Audit each
   one**: several may be reads that RLS was carrying, and an API route needs
   its own authorisation — this is where a careless migration opens a hole.
4. Refresh moves server-side: on a 401 from the API, call
   `POST /auth/session/refresh` once and retry. Rotation keeps working, because
   it is Supabase's and we are only moving who asks.
5. The flows that land a token in a URL — password reset, email verification,
   OAuth returns — post it to `POST /auth/session` to exchange for cookies, and
   the URL is replaced immediately so it does not sit in history.

### Stage 4 — CSRF, which the cookie makes necessary

Double-submit: a non-HttpOnly `csrf` cookie plus an `X-CSRF-Token` header the
app echoes, compared on every unsafe method. `SameSite=Lax` is the first line;
this is the second, and the payment routes are the reason to have one.

Also: an `Origin`/`Referer` check on unsafe methods in the Worker, which is
cheap and catches the simple cases before they reach the function.

### Stage 5 — remove the old path

Delete the flag, the header-attaching helper and the `localStorage` fallback.
Not before: a rollback has to stay possible until the new path has carried real
traffic for a week.

---

## Deliberately not in this plan

- **No change to the edge functions' own auth.** Every guard keeps taking a
  bearer token. The translation is the Worker's job, and a second
  authentication scheme inside 1,600 routes is how one of them ends up wrong.
- **No hand-rolled refresh rotation.** Supabase's has reuse detection and is
  proven in this project's own data.
- **No `SameSite=Strict`.** It breaks arriving from an emailed link.
- **No cookie on `*.supabase.co`.** We do not control that domain for cookie
  purposes; this works precisely because the API is on ours.
- **No big-bang cutover.** The app takes live card payments; auth is the one
  system where "mostly working" is indistinguishable from an outage.

---

## Decisions that are Eric's

1. **Is the XSS-theft risk worth the CSRF surface?** The honest answer is that
   it is a real improvement and not a large one, and it costs a week of careful
   work on a live app. Shortening the token expiry to 900s — one dashboard
   field — removes more risk per hour spent than this whole migration.
2. **Do the 38 direct calls move, or does a token stay in JS for them?** A
   hybrid is possible and is the usual compromise, and it means the token is
   still readable by script, which gives up most of the benefit. Recommended:
   move them, or do not start.
3. **When.** Not while payment paths are being actively changed.

---

## Verification for the whole thing

- Sign in, close the tab, reopen: still signed in, and
  `localStorage` holds no token (`Object.keys(localStorage)` in the console).
- `document.cookie` does **not** show the access cookie. If it does, HttpOnly
  is not set and the whole exercise bought nothing.
- A revoked token is refused on the next request — the Stage-0 work already
  tested, and it must keep holding through every stage.
- A payment, end to end, from an emailed quote link in a browser that has never
  signed in.
- On an iPhone, on production. Cookie attributes behave differently in Safari
  and that is where Eric tests.
