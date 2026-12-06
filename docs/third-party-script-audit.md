# Third-Party Script / Origin Audit — Client-Side App

Scope: `src/`, `index.html`, `public/`, `api/`, `cloudflare/`, `package.json`. Excludes `node_modules`, `dist/`, `supabase/functions/server-dist/`, `*-1.*` duplicates. Verified 2026-11-16 against the working tree (`git status`: only `supabase/functions/server/taskDigest.generated.ts` modified, unrelated to this audit).

## Posture, one line

No remote `<script>` is loaded from `index.html` and nothing in `src/` dynamically injects one; the only runtime-loaded remote script is Stripe's own SDK (`js.stripe.com`, via the bundled `@stripe/stripe-js`, on an authenticated checkout route) — everything else third-party is images, audio/video assets, map tiles, or iframe embeds, and nearly all of it is already fenced by a real `Content-Security-Policy` in `vercel.json`.

## Table

| Third party | Host | Load mechanism | Routes/pages | Auth required? | What it can access |
|---|---|---|---|---|---|
| Stripe.js SDK | `js.stripe.com` | Remote `<script>` injected at runtime by `@stripe/stripe-js`'s `loadStripe()` | `stripe-checkout` / `checkout` → `StripeCheckout.tsx:11,24` | Yes (not in `publicRoutes`, `App.tsx`) | Runs in its own CSP-sandboxed iframe context Stripe controls; sees card input only, never the page's cookies/localStorage/Supabase token |
| Stripe Checkout/Elements frames | `js.stripe.com`, `hooks.stripe.com` | `<iframe>` (via Stripe Elements) | same as above | Yes | Isolated Stripe-controlled frame; CSP `frame-src` explicitly allow-lists both hosts |
| MapTiler | `api.maptiler.com` | `fetch`/XHR (style JSON + raster/vector tiles) via bundled `maplibre-gl`, key from `mapTiles.ts:72` or server-issued style URL | `exchange` (Phoenix Exchange directory map), `ExchangeMap.tsx` | No — `exchange` is public (`App.tsx` publicRoutes ~line 509) | Receives map viewport bounds/zoom and the publishable, origin-locked key; no cookies/session sent (anon fetch) |
| OpenStreetMap Nominatim | `nominatim.openstreetmap.org` | `fetch` (geocoding) | `ClientWorkRequestForm.tsx:904,921` (work-request lead form) | Form is reachable from `get-quote`/`request-service`, both public | Sends the typed street address in the query string; no auth header |
| OpenStreetMap embed | `www.openstreetmap.org` | Un-sandboxed `<iframe>`, static export view | `PropertyRecordsPanel.tsx:117,121` → `property-ai-enterprise/pai`, `condo-association-portal`, `landlord-portal` | Yes, all three routes are behind auth | No `allow`/`sandbox` set; frame can run OSM's own scripts/navigate itself inside its own origin only. CSP `frame-src` allow-lists `https://www.openstreetmap.org` |
| OpenStreetMap tiles (unused path) | `*.tile.openstreetmap.org` | Allow-listed in CSP `img-src` | none found rendering it | — | Dead allowance — no code reference found in `src/` |
| YouTube embeds/thumbnails | `www.youtube.com`, `img.youtube.com` | `<iframe>` (video id only, regex-derived) + `<img>` thumbnail | `VideoRecreationEngine.tsx:1606,1637` (`enterprise-content-center`/`ad-studio`), `SocialMediaManager.tsx:101,109`, `FeaturedDealsReels.tsx:124,133`, `VendorPortalView.tsx:735` | All behind auth except `FeaturedDealsReels` (see risk note below) | Standard YouTube iframe; CSP `frame-src`/`img-src` allow both hosts |
| Arbitrary reel URL (not vetted to a host) | varies — whatever `reel.embedUrl`/`reel.url` is | Un-sandboxed `<iframe>`, `allow="autoplay; encrypted-media"` | `FeaturedDealsReels.tsx:120-127,217-223` — rendered on **every** portal incl. the **public, unauthenticated** `customer-portal`/`customer-portal-app` route (`App.tsx` publicRoutes ~637) | **No**, for the customer-portal instance | See Findings #1 — mitigated at runtime by CSP `frame-src` (only `self blob: js.stripe.com hooks.stripe.com www.youtube.com www.youtube-nocookie.com www.openstreetmap.org`), so a non-allow-listed origin is blocked by the browser, not by app logic |
| Unsplash stock photography | `images.unsplash.com` | `<img>` (static URLs in data/config) | `directoryLandingSections.ts:43+` (`directory-landing-page`, public), `projectsData.ts`, `SocialProofWidget.tsx:17+` (`PublicStore.tsx` → `public-store`, public), `index.html:63` preconnect | Mixed — mostly public marketing pages | Request reveals viewer IP/UA/referrer to Unsplash; no identifiers/payload sent. CSP `img-src` allow-lists the host |
| First-party CDN (client's own media host) | `files.cdn-files-a.com` | `<img>` | `BlogManager.tsx:82+`, `CustomerPortal.tsx:82,99`, `PhotoImporter.tsx:270`, `seedWebsitePhotos.ts:9+` | Mixed (blog is public via `/blog` rewrite; customer portal/photo importer behind auth) | Image bytes only; CSP `img-src` allow-lists host |
| Google sample video bucket | `commondatastorage.googleapis.com` | `<video src>` | `CustomerPortalView.tsx:453,462,471` (demo reel content) — `customer-portal` (public) | No | Standard HTTP range request for an MP4; CSP `media-src` allow-lists host |
| Openverse (audio search) | `api.openverse.org` | `fetch` | `freeMusicSearch.ts:59,71` — used from `EnterpriseContentCenter.tsx` (ad/content studio) | Yes | Sends search query text only; CSP `connect-src` allow-lists host |
| Freesound / Wikimedia Commons (audio playback results) | `cdn.freesound.org`, `upload.wikimedia.org` | `<audio>`/`fetch` of URLs Openverse returns | same as above | Yes | Media bytes only; both hosts are in CSP `media-src`/`connect-src` |
| Wikimedia Commons (static logo asset) | `upload.wikimedia.org` | `<img>` | `ProjectDetailsModal.tsx:826` (Grainger partner logo) | behind auth (project detail modal) | **Not in CSP `img-src`** — see Findings #4; image silently fails to load in production |
| Google Fonts | `fonts.googleapis.com`, `fonts.gstatic.com` | Allow-listed in CSP (`style-src`, `font-src`) + `index.html:62` preconnect | — | — | Dead allowance — no `<link rel=stylesheet>` or `@font-face` found referencing either host (`src/styles/fonts.css` is empty) |
| Figma Site (design preview) | `author-canon-65421010.figma.site` | Same-origin Vercel rewrite (`vercel.json` `/design`, `/design/:path*`) | `/design*` (not an app route; served by Vercel before the SPA) | N/A (publicly reachable path) | Full third-party page served at the app's own origin/TLS cert; can set cookies scoped to `theblackphoenixcompany.com` path `/design`, cannot read the SPA's localStorage/sessionStorage (separate path, but same origin for cookie purposes) |
| First-party API via Cloudflare | `api.theblackphoenixcompany.com`, `plzsvzwwcdopnawtiwzm.supabase.co` | `fetch`/`wss` | everywhere (`apiConfig.ts:106,114`) | — | **Not third-party** — `api.theblackphoenixcompany.com` is a Cloudflare Worker (`cloudflare/origin-proxy.js`) proxying to the project's own Supabase backend; the raw `.supabase.co` host is the same backend, kept as rollback |

## Notable items — evidence and risk

### 1. `FeaturedDealsReels` arbitrary-origin iframe, reachable by unauthenticated visitors
- `src/app/components/portals/FeaturedDealsReels.tsx:120-127` — `getEmbedUrl()` returns `reel.embedUrl` or `reel.url` verbatim if it isn't a recognized YouTube link.
- `:217-223` — rendered with no `sandbox`, `allow="autoplay; encrypted-media"`.
- `:76-81` — reel list comes from an anonymous `fetch('${SERVER}/public/reels', {Authorization: Bearer <anon key>})`, filtered to `featured && approved` server-side.
- `src/app/components/portals/CustomerPortalView.tsx:1924` renders this component, and `customer-portal`/`customer-portal-app` are listed public in `src/app/App.tsx` (~line 637-638).
- Risk: an approved reel whose URL isn't recognized as YouTube renders as a live iframe to anonymous site visitors. **Mitigated today** by the CSP `frame-src` allow-list (`self blob: js.stripe.com hooks.stripe.com www.youtube.com www.youtube-nocookie.com www.openstreetmap.org`) — Chrome/Firefox/Safari will refuse to load any other origin in that frame regardless of what the component passes it. The exposure is: (a) the CSP is the *only* control, enforced client-side and reversible if the header is ever dropped/misconfigured, and (b) within the allowed hosts an attacker-controlled YouTube/OSM URL still renders to the public with no server-side URL validation.

### 2. Retargeting pixel snippets — confirmed display-only
- `src/app/pages/RetargetingPixelSetup.tsx:69-160` define `codeSnippet` as plain template strings for five platforms (Meta, Google Ads, GA4, TikTok, Snap).
- `:261` is the only place `codeSnippet()` is invoked; the result (`snippet`) feeds a copy-to-clipboard/reveal UI, never `dangerouslySetInnerHTML` or a DOM script insertion.
- Repo-wide check: `grep -rn "createElement('script')\|appendChild(script)" src/` → no matches. Confirms claim #2 fully — no code path anywhere injects these, or any other, remote tags.

### 3. `VideoRecreationEngine` / `PropertyRecordsPanel` embeds are origin-constrained (confirmed, not arbitrary)
- `src/app/components/VideoRecreationEngine.tsx:1604-1606,1636-1644` — `embedSrc` is only ever `''` or a `https://www.youtube.com/embed/<11-char id>` string built from a regex match; TikTok URLs are explicitly set to `''` (`:1607-1608`) rather than embedded. Used in `EnterpriseContentCenter.tsx:3627` → `enterprise-content-center/content-center/ad-studio/marketing-command`, all behind auth.
- `src/app/components/property/PropertyRecordsPanel.tsx:104-121` — `OsmMap()` builds its `src` only from `https://www.openstreetmap.org/export/embed.html?bbox=...` with numeric lat/lon; no attacker-controlled string reaches the `src`. Used in `PropertyAIEnterprise.tsx:1209`, `CondoAssociationPortalView.tsx:979`, `LandlordPortalView.tsx:680` — all behind auth.

### 4. CSP `img-src` gap: Wikimedia logo silently fails
- `ProjectDetailsModal.tsx:826` — `<img src="https://upload.wikimedia.org/wikipedia/commons/7/76/Grainger_Logo.svg">`.
- `vercel.json` CSP `img-src` allow-list does **not** include `upload.wikimedia.org` (only `media-src`/`connect-src` do). The browser blocks this image in production. Not a security exposure — the opposite, a CSP that's slightly stricter than the code expects — but it's a verified functional mismatch worth fixing by either adding the host to `img-src` or swapping to a first-party-hosted logo.

### 5. Dead CSP/preconnect allowances
- `index.html:62` preconnects to `fonts.googleapis.com`; CSP `style-src`/`font-src` allow `fonts.googleapis.com`/`fonts.gstatic.com`. `src/styles/fonts.css` is empty and no `@font-face`/`<link rel=stylesheet>` references either host anywhere in `src/`. Pure attack-surface with no functional benefit.
- `*.tile.openstreetmap.org` is allow-listed in CSP `img-src` with no corresponding code reference found.

### 6. Stripe SDK — the one real remote script
- `src/app/pages/StripeCheckout.tsx:11,24` — `loadStripe(STRIPE_PUBLISHABLE_KEY)` from `@stripe/stripe-js`, which injects `<script src="https://js.stripe.com/...">` at runtime. This is the only place any code in `src/` causes a third-party `<script>` tag to be added to the DOM.
- Route `stripe-checkout`/`checkout` is **not** in `App.tsx`'s `publicRoutes`, so it requires an authenticated session to reach.
- CSP `script-src` explicitly allow-lists `https://js.stripe.com`; `frame-src` allow-lists `js.stripe.com`/`hooks.stripe.com` for the Elements iframe. This is exactly how Stripe is supposed to be integrated (PCI SAQ A) — no finding here beyond confirming it's the one exception to "no remote script."

### 7. `public/sw.js` — push notifications only, no third-party contact
- `public/sw.js:1-32` — `install`/`activate`/`push`/`notificationclick` handlers only; shows a notification using same-origin icon paths, navigates within `self.location.origin`. No `fetch`/third-party host anywhere in the file.
- Registered from `src/app/utils/pushNotifications.ts:39` — `navigator.serviceWorker.register('/sw.js')` (first-party path).

### 8. `public/verify-route.html` — standalone, no third party
- `public/verify-route.html` — one inline `<script>` that calls `fetch('/version.json')` (first-party, same-origin) and sets `window.location.href` to `/customer-documents`. No remote host, no third-party script.

### 9. `cloudflare/origin-proxy.js` — server-side only, not client-reachable
- Proxies `api.theblackphoenixcompany.com/*` to `plzsvzwwcdopnawtiwzm.supabase.co` (first-party backend) — see `SUPABASE_HOST` constant and the rewrite logic.
- One additional outbound path, `/__osm/interpreter` → `https://overpass-api.de/api/interpreter` (Overpass/OpenStreetMap query API), but it is POST-only, gated behind `X-Edge-Auth: <EDGE_ORIGIN_SECRET>`, and called only from the server's own ingest job (`exchangeIngestRun.ts`, outside `src/`). The browser never reaches this path — it is backend-to-backend and out of scope for a client-side third-party audit, included here only because it lives in a file this task was asked to check.

### 10. `api/render.js`, `api/sitemap.js` — no injected third-party markup
- Both fetch only the app's own Supabase function (`API` constant, `plzsvzwwcdopnawtiwzm.supabase.co/functions/v1/make-server-3eae23a6`) and the app's own built `index.html` (`render.js:221`), rewriting meta tags and injecting a first-party JSON-LD `<script type="application/ld+json">` (`render.js:63-69`, escaped to prevent tag-breakout per the inline comment). No third-party `<script>`, iframe, or host appears in either file.

### 11. Bundled npm dependencies — aggregate
- Confirmed **no runtime remote-asset/CDN fetch**: `@mui/material`, `@emotion/*`, `recharts`, `three`/`@react-three/fiber`/`@react-three/postprocessing`, `jspdf`/`jspdf-autotable`, `exceljs`, `qrcode`, `embla-carousel-react`, `react-slick`, `lucide-react`, `date-fns`, `uuid`, `lz-string`, Radix UI set, `cmdk`, `sonner`, `vaul`, `next-themes`, `input-otp`, `react-dnd*`, `react-popper`, `react-resizable-panels`, `react-responsive-masonry`, `hono` (server-side only). `@react-three/drei`'s `<Environment>` was deliberately used in lightformer/in-scene mode specifically to avoid its HDRI-CDN-fetching `preset` prop (`src/app/lib/deckTextures.ts:1-18`, `DeckViewer3D.tsx:503-512` — documented in code comments as a prior bug fix).
- Confirmed **remote at runtime**: `@stripe/stripe-js` (Finding #6), `maplibre-gl` (MapTiler tiles, table row above) — the only two.
- `maplibre-gl` is in `dependencies` but its only consumers are `exchangeBrowseStyles.ts`, `ExchangeDirectory.tsx`, `mapTiles.ts`, `ExchangeMap.tsx`, `exchangeGeo.ts` (all the public Phoenix Exchange map feature) — not dead weight, just narrowly scoped.

### 12. Content-Security-Policy — exists and is substantive
- `vercel.json` → `headers[].headers` → `Content-Security-Policy`, applied to all paths (`source: "/(.*)"`). Also sets `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy` (camera/mic/geo/payment restricted to `self`, everything else denied), `Referrer-Policy: strict-origin-when-cross-origin`, HSTS, `X-Content-Type-Options: nosniff`.
- `script-src` is `'self'` plus two specific SHA-256 hashes (the two inline scripts in `index.html`) plus `https://js.stripe.com` — **no `'unsafe-inline'`, no `'unsafe-eval'`**. This means the five `dangerouslySetInnerHTML` call sites found in `src/` (`Blog.tsx:196`, `AiSeoEngine.tsx:583`, `EmailCenter.tsx:440,473`, `ProjectDetailsModal.tsx:630`) cannot execute injected `<script>` or inline event-handler JS even if their HTML source were attacker-controlled — the CSP is the real backstop for those, not output sanitization.
- `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN` prevent the app itself from being framed elsewhere (clickjacking).
- This is the control that makes every "allow-listed" row in the table above actually enforced rather than aspirational.

## Findings, highest risk first

1. **Public, unauthenticated iframe with an attacker-reachable `src` (within CSP's allowed hosts).** `FeaturedDealsReels.tsx:120-127,217-223`, reachable via the public `customer-portal` route. The only control is the CSP `frame-src` allow-list, not server-side URL validation on `reel.url`/`reel.embedUrl`. Remediation: validate on the server that a reel's URL resolves to a YouTube (or other explicitly supported) embed before marking it `approved`/`featured`, so the app doesn't depend solely on the CSP header surviving every future deploy.
2. **CSP is the single enforcement point for all of the above, and it lives in a Vercel config file that's easy to edit without realizing the blast radius.** A future edit to `vercel.json` headers (or a migration off Vercel) that drops or narrows `frame-src`/`script-src` silently removes the only thing stopping #1 from becoming a real open-iframe/clickjacking vector, and dropping `script-src`'s hash-pinning would silently allow `'unsafe-inline'`-style injection. Remediation: add a smoke test (already have `scripts/smoke.mjs`/`scripts/security-probe.mjs`) that asserts the deployed CSP header still contains the expected directives.
3. **Wikimedia image blocked by CSP (`ProjectDetailsModal.tsx:826`).** Cosmetic only, but it's a confirmed real-world break caused by the img-src/media-src split. Remediation: add `upload.wikimedia.org` to `img-src`, or self-host the logo asset.
4. **Two dead allow-list entries** (`fonts.googleapis.com`/`fonts.gstatic.com`, `*.tile.openstreetmap.org`) widen the CSP for no functional benefit. Remediation: drop them from `vercel.json` the next time the CSP is touched; keep the allow-list minimal since it's the backstop identified in Finding #2.
5. **`maplibre-gl`'s MapTiler key is a client-visible publishable key** (`mapTiles.ts:72`, or server-issued via `/exchange/map-style`) — already documented in-code as relying on MapTiler's origin-restriction, not secrecy; no action needed, included here only as a confirmed exposure (any visitor to the public `exchange` route can read the key from the network tab, but it's unusable outside the registered origins).
