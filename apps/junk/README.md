# Black Phoenix Junk — the phone app

Photographs in, the server's estimate out. It is **not** a pricer and **not** a
WebView around the website: the camera is the reason it exists natively, and
every figure on the screen is the server's.

## What has and has not been proven

Written and committed, and **never run**. This repository is on Windows: there
is no iOS simulator and no Metro run behind these files, so nothing here has
rendered on a device. The parts that *are* verified are the ones that could be:
`packages/junk-api` is covered by `tests/junkApiContract.test.ts`, which reads
the live server's own source and fails when the contract drifts.

Treat the first `expo start` as the real test. Expect to fix things.

## First run, on your phone, costing nothing

```sh
cd apps/junk
cp .env.example .env.local        # then fill in the two values
npm install
npx expo install --fix            # reconciles every version to the Expo SDK
npx expo start
```

Scan the QR code with **Expo Go** on the iPhone. That proves the capture flow,
the HEIC conversion and the real estimate without an Apple account and without
a single build minute.

`expo install --fix` is not optional and is not tidiness. The versions pinned in
`package.json` were written by hand against SDK 54 and have never been resolved
by the tool that knows what matches what.

## The two environment values

Only publishable values, because Expo inlines anything prefixed
`EXPO_PUBLIC_` into the bundle that ships to every phone.

| key | what it is |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the publishable / anon key — the same one the website already ships |

**Never** a service-role key. `src/config.ts` reads these two and nothing else,
and an unconfigured build says so on screen instead of failing every estimate
with a network error.

## How the shared package is reached

`@blackphoenix/junk-api` lives at `packages/junk-api`, above this folder.

- `metro.config.js` adds `packages/` to `watchFolders` and maps the specifier
  with `resolver.extraNodeModules`. That mapping is the only mechanism —
  deliberately not a Babel alias as well.
- `resolver.nodeModulesPaths` and `disableHierarchicalLookup` keep this app off
  the repository root's `node_modules`, which holds the **website's** React. Two
  copies of React in one bundle is the "Invalid hook call" crash, and it gets
  blamed on the app.

`apps/*` is deliberately **not** a pnpm workspace project. `pnpm install` at the
root installs every workspace project, so Expo and React Native in the workspace
would put a ~1 GB install on the Vercel builder — which already runs out of
memory on this app's sourcemaps — on the critical path of every website deploy.
This app installs itself.

## Building it — EAS

Run `npm run preflight` first, always. It checks everything that is knowable on
this machine and would otherwise fail ten minutes into a build on a server: a
missing or wrongly-sized icon, an icon with an alpha channel, an `eas.json`
profile with no server in it, a secret key where a publishable one belongs, a
Metro config that cannot see the shared package, an `.easignore` that would
leave that package behind. `npm run build:preview` runs it for you.

```sh
npm run preflight        # say what is missing, if anything
npx eas login            # Eric's Expo account
npx eas init             # writes the real extra.eas.projectId into app.json
npm run build:preview    # an installable build, no store involved
npm run build:production # the one that goes to App Store Connect
npm run submit
```

### Where the build gets its files

EAS archives from the **git repository root**, not from `apps/junk` — it makes
a shallow clone of the repository and copies the working directory into it.
That is exactly what this app needs, because `packages/junk-api` lives above it
and would be missing from an app-directory-only archive.

It also means the whole website goes up with every build unless told otherwise,
so there is an `.easignore` at the repository root. Note that when `.easignore`
exists EAS uses it **instead of** `.gitignore`, which is why the usual suspects
are repeated in it. It is deliberately conservative — a slow upload is a much
better failure than a build that cannot resolve a file — and `preflight`
refuses an `.easignore` that would exclude `packages/`.

### The two environment values in `eas.json`

Filled in, for all three profiles, with the same **publishable** pair the
website already ships in its own bundle (`src/app/utils/supabase/info.tsx`).
They are not secrets: `EXPO_PUBLIC_*` is inlined into the bundle every phone
gets, which is exactly why only publishable values may ever appear there.
`preflight` fails if a `sb_secret_` or service-role key turns up in one, and a
test pins the values against the website's copy so the two cannot drift apart.

## What is still missing before the App Store

Accounts and decisions rather than code:

1. **An Expo account**, for `eas login` and `eas init`. Free.
2. **An Apple Developer Program account**, $99/year, in Eric's name. Nothing
   reaches TestFlight or the store without it.
3. **A privacy policy URL and the App Privacy answers.** The app collects
   photographs, an email address and a typed name; the photographs are sent to
   our server and to the model that reads them. That has to be declared
   accurately.

## The icons

`assets/icon.png`, `assets/adaptive-icon.png` and `assets/splash.png` are
generated from `public/bpb-phoenix-logo.png` by `node scripts/make-icons.mjs`.
Re-run it whenever the logo changes rather than editing the PNGs.

The phoenix is **recoloured**, and that is the whole point of the script. The
logo is a black bird with a thin orange outline on transparency: perfect on the
white website, invisible as an app icon, because iOS does not support
transparency in app icons at all — it flattens alpha onto black, so a straight
export would be a black bird on a black square. Every opaque pixel becomes
Black Phoenix orange and the background becomes Black Phoenix black. The
artwork's detail lives in the transparent gaps between the feather shapes, not
in the fill, so inverting the fill keeps every line.

`icon.png` is written with **no alpha channel at all** — not alpha that happens
to be opaque, which App Store Connect also rejects.

## Signing in

Optional, and it must stay optional: *"anyone can try the pricer"*. The sign-in
screen can be walked past, the account line at the top can be ignored, and
`readEstimate` is called with a null token when nobody is signed in — the server
falls back to the anon key and meters the attempt per address per day.

What it buys is the server's business: the estimate attaches to the account
rather than to an address and a day, and the signup discount applies. This app
only decides which token to send, in exactly one place.

Sessions persist in `AsyncStorage` under the same key the website uses, and the
token refreshes only while the app is in front — React Native has no page
lifecycle, so an unmanaged refresh timer runs into an iOS suspend and comes back
with a stale token.

## Deliberate limitations

- **No offline queue.** Pricing needs the server, so an offline estimate is not
  a thing that exists. Capturing offline and uploading later is a real feature
  and would be built as one, not faked with a cache.
- **Photographs are resized to 1600px at 70% JPEG.** Twelve phone photographs
  base64-encoded is over 60 MB of JSON and the edge function refuses the body
  long before the model sees it. The reader identifies objects and judges
  volume; it does not read serial numbers.
