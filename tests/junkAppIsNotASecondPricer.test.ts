/**
 * THE PHONE APP ASKS FOR A PRICE. IT NEVER WORKS ONE OUT.
 *
 * `apps/junk` cannot be run from this repository — Windows, no iOS simulator,
 * no Metro behind it — so these are source-text assertions rather than a render.
 * That is a weaker test than opening the app, and it is deliberately aimed at
 * the mistakes that would be INVISIBLE on a device rather than at ones a first
 * launch would reveal immediately.
 *
 * The file is read, not imported: importing `App.tsx` here would need React
 * Native's types, which belong to that app's own install and not to this
 * repository's typecheck.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

/** Source with its comments removed, for rules about what the CODE does. */
const codeOnly = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

const app = read('apps/junk/App.tsx');
const theme = read('apps/junk/src/theme.ts');
const photos = read('apps/junk/src/photos.ts');
const config = read('apps/junk/src/config.ts');
const session = read('apps/junk/src/session.ts');
const metro = read('apps/junk/metro.config.js');
const appJson = JSON.parse(read('apps/junk/app.json'));
const workspace = read('pnpm-workspace.yaml');

/* ── it is not a second pricer ───────────────────────────────────────────── */

test('the app carries no rates of its own', () => {
  /*
   * The whole reason the shared package exists. A phone with a copy of the rate
   * card would be a second answer to "what does this cost", and it would drift
   * the first time Eric changed a rate in settings.
   */
  for (const source of [app, theme, photos, config]) {
    assert.ok(!/perTon|perHour|perLoad|disposalPerTon|rateCard|minimum:\s*\d/.test(source),
      'a rate leaked into the phone app');
  }
});

test('the app does no arithmetic on money', () => {
  /* Rounding for display is allowed. Multiplying or adding is not. */
  assert.ok(!/cost\s*[*+/-]|\*\s*(unitCost|quantity)|reduce\([^)]*cost/.test(app),
    'the app computes a figure instead of rendering the server\'s');
});

test('the figures are rendered as whole dollars, never divided by a hundred', () => {
  /*
   * `trashTakeoff.ts` works in dollars, and the website renders with
   * `$${Math.round(n).toLocaleString()}`. A `/ 100` here would show a $900 job
   * as $9, and a phone in a driveway is exactly where nobody would catch it.
   */
  assert.match(theme, /Math\.round\(amount\)\.toLocaleString/);
  assert.ok(!/\/\s*100/.test(theme), 'a cents conversion appeared in the formatter');
  assert.ok(!/\/\s*100/.test(app), 'a cents conversion appeared in the screen');
  assert.ok(!/export const money/.test(theme), 'a cents helper came back to be reached for by mistake');
});

test('the price comes from one call, through the shared package', () => {
  assert.match(app, /import \{[^}]*readEstimate[^}]*\} from '@blackphoenix\/junk-api'/s);
  /* A private fetch would be a second client with its own idea of the contract. */
  assert.ok(!/fetch\(/.test(app), 'the screen calls fetch directly');
  /*
   * The route must not appear as a STRING the screen could call. It is named in
   * the file's opening comment, which is documentation rather than a second
   * client, so comments come out before this is judged — a test that cannot
   * tell prose from code is a test that gets weakened to shut it up.
   */
  assert.ok(!/['"`][^'"`]*trash-estimator/.test(codeOnly(app)),
    'the screen knows the route; only the package should');
});

/* ── the evidence reaches the screen ─────────────────────────────────────── */

test('every estimate shows what it was based on, not just the number', () => {
  /*
   * A range with no reasoning behind it is a guess with a price on it. The
   * server returns the observation behind each line, what it had to assume,
   * what it could not see, what we refuse to take and whether it needs a visit.
   * All of it is rendered.
   */
  for (const field of ['line.from', 'line.assumed', 'needsSiteVisit', 'siteVisitReasons', 'refused', 'excluded', 'basis']) {
    assert.ok(app.includes(field), `the estimate screen never shows ${field}`);
  }
});

test('an assumed figure is counted and said out loud', () => {
  assert.match(app, /const assumedCount = useMemo/);
  assert.match(app, /assumedCount > 0/);
  assert.match(app, /line\.assumed/);
});

/* ── the phone-specific traps ────────────────────────────────────────────── */

test('photographs are converted to JPEG on the device', () => {
  /*
   * An iPhone shoots HEIC. The server SKIPS a frame it cannot read rather than
   * failing, so an unconverted upload is a thinner estimate with nothing on
   * screen to say why — the quietest possible way to be wrong about money.
   */
  assert.match(photos, /SaveFormat\.JPEG/);
  assert.match(photos, /data:image\/jpeg;base64,/);
  assert.match(photos, /HEIC/);
});

test('photographs are resized before they are sent', () => {
  /* Twelve phone photographs base64-encoded is over 60MB of JSON and the edge
     function refuses the body long before the model sees it. */
  assert.match(photos, /const LONG_EDGE = \d{3,4};/);
  assert.match(photos, /resize: \{ width: LONG_EDGE \}/);
});

test('decoding is one at a time, not twelve at once', () => {
  /* Twelve simultaneous decodes of a 12-megapixel photograph is how an older
     phone runs out of memory and the app vanishes with no message. */
  assert.ok(!/Promise\.all\([^)]*toJpegDataUri/.test(photos), 'the conversions run in parallel');
  assert.match(photos, /for \(const asset of taking\)/);
});

test('permission is asked for when it is needed, and a refusal is explained', () => {
  assert.match(photos, /requestCameraPermissionsAsync/);
  assert.match(photos, /requestMediaLibraryPermissionsAsync/);
  assert.match(photos, /class PermissionRefused/);
  assert.match(app, /PermissionRefused/);
});

test('iOS has a reason string for both prompts, or Apple rejects the build', () => {
  const plist = appJson.expo.ios.infoPlist;
  assert.match(plist.NSCameraUsageDescription, /photograph|camera/i);
  assert.match(plist.NSPhotoLibraryUsageDescription, /photograph/i);
  /* Both must say what it is FOR. "This app needs camera access" is the kind of
     string that comes back from review. */
  for (const key of ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription']) {
    assert.ok(plist[key].length > 40, `${key} is too thin to explain itself`);
  }
});

/* ── nothing secret ships to a phone ─────────────────────────────────────── */

test('only publishable values are read from the environment', () => {
  assert.match(config, /EXPO_PUBLIC_SUPABASE_URL/);
  assert.match(config, /EXPO_PUBLIC_SUPABASE_ANON_KEY/);
  /* Expo inlines EXPO_PUBLIC_* into the bundle every phone gets. */
  assert.ok(!/SERVICE_ROLE|service_role|SECRET_KEY/.test(config + app + photos + session),
    'a secret key name appears in the phone app');
  /* A key pasted in rather than read from the environment. Supabase keys are
     JWTs or `sb_`-prefixed, and neither belongs in source. */
  assert.ok(!/eyJ[A-Za-z0-9_-]{20,}|sb_secret_/.test(config + app + photos + session),
    'a key is hardcoded in the phone app');
});

test('an unconfigured build says so instead of failing every estimate', () => {
  /* The website called a function that did not exist for three months because
     every caller caught the failure and logged a warning. */
  assert.match(config, /class ConfigMissing/);
  assert.match(app, /isConfigured\(\)/);
  assert.match(app, /Not configured/);
});

/* ── the website's deploy is not put at risk ─────────────────────────────── */

test('the phone app is NOT a pnpm workspace project', () => {
  /*
   * `pnpm install` at the root installs every workspace project. Expo and React
   * Native in that workspace would put a ~1GB install on the Vercel builder —
   * which already runs out of memory on this app's sourcemaps — on the critical
   * path of every website deploy.
   */
  assert.ok(!/^\s*-\s*'apps\/\*'/m.test(workspace), "apps/* is in pnpm-workspace.yaml");
  assert.match(workspace, /^\s*-\s*'packages\/\*'/m);
  assert.match(workspace, /`apps\/\*` IS DELIBERATELY ABSENT/);
});

test('the shared package is kept dependency-free, for the same reason', () => {
  const pkg = JSON.parse(read('packages/junk-api/package.json'));
  assert.deepEqual(pkg.dependencies, undefined, 'the shared package grew a dependency');
});

test('Metro is told where the shared package is, and looks here first', () => {
  /* Two copies of React in one bundle is the "Invalid hook call" crash, and it
     gets blamed on the app's own code. Searching this app's own node_modules
     first is what prevents it. */
  assert.match(metro, /watchFolders = \[path\.resolve\(repoRoot, 'packages'\)\]/);
  assert.match(metro, /extraNodeModules = \{/);
  assert.match(metro, /nodeModulesPaths = \[path\.resolve\(projectRoot, 'node_modules'\)\]/);
});

test('hierarchical lookup is NOT disabled, because that broke the app', () => {
  /*
   * This assertion used to require `disableHierarchicalLookup = true`. It was
   * pinning a mistake: the setting looked like the thorough version of
   * "search this app first", and it also stops Metro walking DOWN into a
   * package's own nested dependencies. npm nests rather than hoists plenty of
   * them, so the first real `expo start` — 2026-12-20, the first time this app
   * had ever been run — died on:
   *
   *   Unable to resolve module expo-asset from node_modules/expo/src/Expo.fx.tsx
   *
   * because `expo-asset` sits at `node_modules/expo/node_modules/expo-asset`
   * and the walk that finds it was the walk the setting switched off. The app
   * could not start at all. With it gone the iOS bundle builds: 200, 6.1 MB.
   *
   * Written as a refusal rather than simply deleted, so that nobody re-adds it
   * reasoning from the comment above about the website's React.
   */
  assert.ok(!/disableHierarchicalLookup/.test(codeOnly(metro)),
    'disableHierarchicalLookup is back — it breaks nested dependency resolution');
});

test('babel-preset-expo is a declared dependency, not an accident', () => {
  /*
   * `babel.config.js` names it, and nothing installed it: the first bundle
   * attempt was a 500 reading "Cannot find module 'babel-preset-expo'". It
   * resolved only because `expo install` put it on disk — a fresh clone would
   * have hit the same wall, which is the definition of a missing dependency.
   */
  const pkg = JSON.parse(read('apps/junk/package.json'));
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.ok(all['babel-preset-expo'], 'babel-preset-expo is used but not declared');
  assert.match(read('apps/junk/babel.config.js'), /presets: \['babel-preset-expo'\]/);
});

test('one mechanism resolves the shared package, not two that can disagree', () => {
  const babel = codeOnly(read('apps/junk/babel.config.js'));
  assert.ok(!/module-resolver|alias:/.test(babel), 'a Babel alias competes with Metro');
  assert.match(babel, /presets: \['babel-preset-expo'\]/);
});

/* ── what is honestly missing ────────────────────────────────────────────── */

test('the README says the app has never been run, and lists what is missing', () => {
  /*
   * This is the one that matters most. Written-and-never-run looks exactly like
   * working from the outside, and CLAUDE.md §13 exists because four features
   * had already been built and never pressed.
   */
  const readme = read('apps/junk/README.md');
  assert.match(readme, /never \*\*run\*\*|never run/i);
  for (const missing of ['eas init', 'Apple Developer Program', 'privacy policy']) {
    assert.ok(readme.includes(missing), `the README does not mention ${missing}`);
  }
});

/* ── the icons ───────────────────────────────────────────────────────────── */

/** Width, height and colour type, straight out of the PNG header. */
function pngHeader(path: string) {
  const buf = readFileSync(join(root, path));
  assert.equal(buf.toString('ascii', 1, 4), 'PNG', `${path} is not a PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
    bytes: buf.length,
  };
}

test('every icon app.json names is a real file at the right size', () => {
  /* A missing one fails the build; a zero-byte placeholder passes it and ships
     a black square, which is worse because nobody finds out until review. */
  for (const asset of ['assets/icon.png', 'assets/adaptive-icon.png', 'assets/splash.png']) {
    const path = `apps/junk/${asset}`;
    assert.ok(existsSync(join(root, path)), `${asset} is missing`);
    const png = pngHeader(path);
    assert.equal(png.width, 1024, `${asset} is ${png.width}px wide`);
    assert.equal(png.height, 1024, `${asset} is ${png.height}px high`);
    assert.ok(png.bytes > 10_000, `${asset} is ${png.bytes} bytes — too small to be artwork`);
  }
});

test('the app icon has NO alpha channel', () => {
  /*
   * App Store Connect rejects an icon that merely HAS the channel, opaque or
   * not. Colour type 2 is RGB; 6 would be RGBA. The other two keep theirs: the
   * Android foreground is masked by the launcher and the splash is composited
   * over `#0a0a0a`.
   */
  assert.equal(pngHeader('apps/junk/assets/icon.png').colorType, 2);
  assert.equal(pngHeader('apps/junk/assets/adaptive-icon.png').colorType, 6);
  assert.equal(pngHeader('apps/junk/assets/splash.png').colorType, 6);
});

test('the icons are generated from the logo, not drawn by hand', () => {
  /* Binary assets with no recipe are the ones nobody dares change. */
  const script = read('apps/junk/scripts/make-icons.mjs');
  assert.match(script, /public', 'bpb-phoenix-logo\.png'/);
  assert.match(script, /const ORANGE = \[0xea, 0x58, 0x0c\]/);
  assert.match(script, /const BLACK = \[0x0a, 0x0a, 0x0a\]/);
  assert.match(read('apps/junk/README.md'), /node scripts\/make-icons\.mjs/);
});

/* ── the privacy declaration tracks what is actually collected ───────────── */

test('every field the app sends is accounted for in the privacy declaration', () => {
  /*
   * THE ONE THAT ROTS SILENTLY.
   *
   * An App Privacy answer is a statement to Apple and to customers about what
   * leaves the phone. Add a field to the request and the declaration is wrong
   * the moment it ships, with nothing anywhere to say so. So the declaration is
   * checked against the shared contract: a new field in `ReadEstimateInput`
   * fails here until somebody decides what it is and writes it down.
   */
  const contract = read('packages/junk-api/src/index.ts');
  const body = contract.slice(
    contract.indexOf('export interface ReadEstimateInput'),
    contract.indexOf('export const MAX_IMAGES'),
  );
  const fields = [...body.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
  assert.ok(fields.length >= 6, 'the request fields could not be read');

  const privacy = read('apps/junk/PRIVACY.md');
  /* What each request field is declared as, by name. `mediaRefs`,
     `workRequestId` and `linkToken` are not sent by this app at all. */
  const declared: Record<string, string> = {
    images: 'Photos or Videos',
    notes: 'Other User Content',
    scope: 'Other User Content',
    zip: 'Coarse Location',
    signedName: 'Name',
    mediaRefs: '',
    workRequestId: '',
    linkToken: '',
  };
  for (const field of fields) {
    assert.ok(field in declared,
      `the request has a new field "${field}" — decide what it is and add it to PRIVACY.md and to this test`);
    const type = declared[field];
    if (type) assert.ok(privacy.includes(type), `PRIVACY.md never declares ${type} for ${field}`);
  }
});

test('the declaration says no tracking, and the dependencies agree', () => {
  const privacy = read('apps/junk/PRIVACY.md');
  assert.match(privacy, /## Tracking: \*\*No\*\*/);
  const deps = Object.keys(JSON.parse(read('apps/junk/package.json')).dependencies);
  for (const dep of deps) {
    assert.ok(!/analytics|segment|amplitude|firebase|facebook|appsflyer|adjust|sentry|mixpanel|branch/i.test(dep),
      `${dep} would make "no tracking" untrue`);
  }
});

test('the two real privacy controls are claimed only because they exist', () => {
  /* EXIF off and a re-encode is why Precise Location can be answered No, and
     the hashed counter is why no IP address is stored. Both are claims about
     code, so both are checked against it. */
  assert.match(photos, /exif: false/);
  const anon = read('supabase/functions/server/anonPricer.ts');
  assert.match(anon, /export function ipDayKey/);
  assert.ok(!/\$\{ip\}|: *ip *,/.test(anon.slice(anon.indexOf('export function ipDayKey'))),
    'the raw address is used in the stored key');
});

test('account deletion is in the app, and the declaration says where', () => {
  /*
   * Apple 5.1.1(v): an app that creates accounts must delete them from inside
   * the app. This test was written when that was a BLOCKER and the server had
   * no such route; it now holds the finished thing instead of the note about
   * it, which is the same invariant from the other side — review will look for
   * the control, and the declaration has to point at it.
   */
  const privacy = read('apps/junk/PRIVACY.md');
  assert.match(privacy, /5\.1\.1\(v\)/);
  assert.match(privacy, /Delete my account/);
  assert.match(privacy, /accountDeletion\.ts/);
  /* The control itself, and the confirmation that is typed rather than tapped. */
  assert.match(app, /Delete my account/);
  assert.match(app, /deleteAccount\(typed\)/);
});

/* ── the EAS build, and what it is allowed to carry ──────────────────────── */

test('every build profile has a server, and none of them has a secret', () => {
  /*
   * An empty profile produces an app that starts, says "Not configured" and
   * looks like a code fault. A secret one is worse: EXPO_PUBLIC_* is inlined
   * into the bundle every phone gets, so a service-role key there is published.
   */
  const eas = JSON.parse(read('apps/junk/eas.json'));
  const profiles = Object.entries<any>(eas.build);
  assert.ok(profiles.length >= 3, 'a build profile disappeared');
  for (const [name, profile] of profiles) {
    assert.match(profile.env?.EXPO_PUBLIC_SUPABASE_URL ?? '', /^https:\/\/[a-z0-9]+\.supabase\.co$/,
      `${name} has no server`);
    assert.ok((profile.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').length > 100, `${name} has no key`);
    assert.ok(!/sb_secret_|service_role/.test(JSON.stringify(profile.env)),
      `${name} carries a secret key`);
  }
});

test('the phone and the website point at the same project', () => {
  /* eas.json cannot import a TypeScript file, so the pair is restated there —
     and pinned here, because two copies that drift is how a build ships
     pointing at a project nobody is using. */
  const info = read('src/app/utils/supabase/info.tsx');
  const ref = /projectId = "([a-z0-9]+)"/.exec(info)![1];
  const key = /publicAnonKey = "([A-Za-z0-9_.-]+)"/.exec(info)![1];
  const eas = JSON.parse(read('apps/junk/eas.json'));
  for (const [name, profile] of Object.entries<any>(eas.build)) {
    assert.equal(profile.env.EXPO_PUBLIC_SUPABASE_URL, `https://${ref}.supabase.co`, name);
    assert.equal(profile.env.EXPO_PUBLIC_SUPABASE_ANON_KEY, key, name);
  }
});

test('the archive keeps the shared package, which lives outside the app', () => {
  /*
   * EAS archives from the GIT ROOT rather than from apps/junk, which is what
   * carries packages/ up with the app. An .easignore that excluded it would
   * upload an app whose shared code is missing, and the failure would appear
   * as a Metro resolution error on a server ten minutes later.
   */
  const rules = read('.easignore').split('\n')
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.ok(!rules.some((r) => /^packages\/?$|^packages\/junk-api/.test(r)),
    '.easignore excludes the shared package');
  assert.ok(!rules.some((r) => /^apps\/?$|^apps\/junk/.test(r)),
    '.easignore excludes the app itself');
  /* When .easignore exists EAS uses it INSTEAD of .gitignore, so node_modules
     has to be repeated or a gigabyte goes up with every build. */
  assert.ok(rules.includes('node_modules/'), '.easignore does not exclude node_modules');
});

test('a build is checked before it is started, not after it fails', () => {
  const pkg = JSON.parse(read('apps/junk/package.json'));
  assert.equal(pkg.scripts.preflight, 'node scripts/check-eas.mjs');
  for (const script of ['build:preview', 'build:production']) {
    assert.match(pkg.scripts[script], /^npm run preflight && eas build/,
      `${script} can start a build without the checks`);
  }
});

test('the preflight refuses the things that actually fail a build', () => {
  const check = read('apps/junk/scripts/check-eas.mjs');
  for (const [what, needle] of [
    ['an unrun eas init', /SET-BY-EAS-INIT/],
    ['an icon with alpha', /has an alpha channel/],
    ['a wrong icon size', /1024x1024/],
    ['an empty profile', /the build ships an app with no server/],
    ['a secret in a profile', /carries a SECRET key/],
    ['a Metro config that cannot see the package', /extraNodeModules/],
    ['an easignore that drops the package', /excludes packages\//],
  ]) {
    assert.match(check, needle as RegExp, `the preflight does not catch ${what}`);
  }
});

/* ── signing in is never a gate ──────────────────────────────────────────── */

test('the pricer is reachable without an account', () => {
  /*
   * Eric: "anyone can try the pricer". The sign-in screen must be walkable
   * past, and a null session must be an ordinary case rather than a branch
   * that refuses to render the pricer.
   */
  assert.match(app, /Carry on without an account/);
  assert.match(app, /session\?\.access_token \?\? null/);
  /* Rendering the pricer must not be conditional on there being a session. */
  assert.ok(!/session \? <Pricer|session && <Pricer/.test(app),
    'the pricer is behind a session check');
});

test('signing in changes exactly one argument', () => {
  const calls = [...app.matchAll(/apiConfig\(/g)];
  assert.equal(calls.length, 1, 'more than one place decides which token is sent');
});

test('a cold start does not flash the signed-out state', () => {
  /* undefined is "not looked yet"; null is "nobody is signed in". Collapsing
     them shows "Sign in" for a frame to somebody who already is. */
  assert.match(app, /useState<Session \| null \| undefined>\(undefined\)/);
  assert.match(app, /session === undefined \? <Waiting \/>/);
});

test('the session is persisted, and refreshed only while the app is in front', () => {
  /* React Native has no page lifecycle: an unmanaged refresh timer runs into an
     iOS suspend and comes back with a stale token. */
  assert.match(session, /storage: AsyncStorage/);
  assert.match(session, /persistSession: true/);
  assert.match(session, /detectSessionInUrl: false/);
  assert.match(session, /AppState\.addEventListener/);
  assert.match(session, /startAutoRefresh\(\)/);
  assert.match(session, /stopAutoRefresh\(\)/);
});

test('a wrong password and an unknown address still read the same', () => {
  /*
   * Supabase answers both identically on purpose — saying which would tell a
   * stranger whether an address has an account here. The friendly rewrite must
   * not undo that, and signUp must not report an existing address either.
   */
  assert.match(session, /That email and password do not match an account\./);
  assert.ok(!/already (registered|exists|has an account)/i.test(codeOnly(session)),
    'the sign-up path distinguishes an existing address');
});

test('no password is ever logged', () => {
  assert.ok(!/console\.(log|warn|error)\([^)]*password/i.test(session + app),
    'a password reaches the console');
});

test('a sign-in failure never throws into the screen', () => {
  /*
   * It must always be possible to carry on and price a job, so the sign-in
   * path reports a problem rather than throwing one.
   *
   * Scoped to that path deliberately: the account-deletion helpers below it DO
   * throw, and should — that screen is a deliberate, confirmed action with a
   * catch around it, and a silent failure there would be far worse than an
   * error message.
   */
  assert.match(session, /export interface Attempt/);
  const signInPath = codeOnly(session).slice(
    session.indexOf('export async function signIn'),
    session.indexOf('deleting the account'),
  );
  assert.ok(signInPath.length > 0, 'the sign-in path could not be isolated');
  assert.ok(!/throw new/.test(signInPath), 'the sign-in path throws');
});
