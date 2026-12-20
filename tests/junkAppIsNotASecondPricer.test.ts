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
  assert.ok(!/SERVICE_ROLE|service_role|SECRET_KEY/.test(config + app + photos),
    'a secret key name appears in the phone app');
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

test('Metro is told where the shared package is, and kept off the website\'s React', () => {
  /* Two copies of React in one bundle is the "Invalid hook call" crash, and it
     gets blamed on the app's own code. */
  assert.match(metro, /watchFolders = \[path\.resolve\(repoRoot, 'packages'\)\]/);
  assert.match(metro, /extraNodeModules = \{/);
  assert.match(metro, /nodeModulesPaths = \[path\.resolve\(projectRoot, 'node_modules'\)\]/);
  assert.match(metro, /disableHierarchicalLookup = true/);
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
  for (const missing of ['icon.png', 'eas init', 'Apple Developer Program', 'privacy policy', 'Sign-in']) {
    assert.ok(readme.includes(missing), `the README does not mention ${missing}`);
  }
});

test('the icons app.json names are listed as missing rather than faked', () => {
  /* A zero-byte placeholder icon would pass a build and ship a black square. */
  for (const asset of ['assets/icon.png', 'assets/splash.png', 'assets/adaptive-icon.png']) {
    assert.ok(!existsSync(join(root, 'apps/junk', asset)),
      `${asset} exists — if it is real artwork, update this test`);
  }
  assert.match(read('apps/junk/README.md'), /`assets\/icon\.png`.*do not exist|do not exist/s);
});
