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

## What is still missing before the App Store

Not placeholders in the code — real work and real accounts, in order:

1. **`assets/icon.png`, `assets/splash.png`, `assets/adaptive-icon.png`.**
   `app.json` names them and they do not exist, so a build will fail until they
   do. 1024×1024 for the icon. The website's `public/pwa-icon-512.png` is the
   right artwork at the wrong size.
2. **`eas init`** — writes the real `extra.eas.projectId`, which currently reads
   `SET-BY-EAS-INIT`.
3. **The two env values in each EAS profile**, which are empty strings in
   `eas.json` so that a build never silently ships pointing at nothing.
4. **An Apple Developer Program account**, $99/year, in Eric's name. Nothing
   reaches TestFlight or the store without it.
5. **A privacy policy URL and the App Privacy answers.** The app collects
   photographs and a typed name; the photographs are sent to our server and to
   the model that reads them. That has to be declared accurately.
6. **Sign-in.** This build prices anonymously, which the server allows and meters
   per address per day. Signing in is one argument — `apiConfig(accessToken)` —
   and it is what connects an estimate to a customer's account and the 5% signup
   discount.

## Deliberate limitations

- **No offline queue.** Pricing needs the server, so an offline estimate is not
  a thing that exists. Capturing offline and uploading later is a real feature
  and would be built as one, not faked with a cache.
- **Photographs are resized to 1600px at 70% JPEG.** Twelve phone photographs
  base64-encoded is over 60 MB of JSON and the edge function refuses the body
  long before the model sees it. The reader identifies objects and judges
  volume; it does not read serial numbers.
