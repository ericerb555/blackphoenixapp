/**
 * EVERYTHING THAT WOULD FAIL A BUILD, CHECKED BEFORE ONE IS STARTED.
 *
 * Run from `apps/junk`:  node scripts/check-eas.mjs
 *
 * A failed EAS build costs a queue slot and ten minutes, and tells you about it
 * in a log on a server. Every check here is something that is knowable in a
 * second on this machine — a missing icon, a projectId nobody ran `eas init`
 * for, an app pointing at no server, a shared package Metro cannot see.
 *
 * It exits non-zero with a list, so `npm run preflight` can go in front of a
 * build and it can be read by a person as a to-do.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(appRoot, '..', '..');
const read = (p) => readFileSync(join(appRoot, p), 'utf8');

const problems = [];
const notes = [];
const fail = (what, how) => problems.push(`${what}\n      → ${how}`);

/* ── the app's own configuration ─────────────────────────────────────────── */

const appJson = JSON.parse(read('app.json'));
const easJson = JSON.parse(read('eas.json'));
const pkg = JSON.parse(read('package.json'));

if (appJson.expo.extra?.eas?.projectId === 'SET-BY-EAS-INIT') {
  fail('No EAS project id.', 'Run `eas init` — it writes the real one into app.json.');
} else if (!appJson.expo.extra?.eas?.projectId) {
  fail('No EAS project id at all.', 'Run `eas init`.');
}

if (!appJson.expo.ios?.bundleIdentifier) {
  fail('No iOS bundle identifier.', 'Set expo.ios.bundleIdentifier in app.json.');
}

/*
 * A build whose env is empty produces an app that starts, says "Not
 * configured", and looks like a code fault. Both values are PUBLISHABLE — the
 * same pair the website already ships in its own bundle — so they live in
 * eas.json rather than in a secret store. A service-role key would not.
 */
for (const [profile, build] of Object.entries(easJson.build)) {
  for (const key of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']) {
    if (!build.env?.[key]) {
      fail(`The "${profile}" profile has no ${key}.`,
        'Fill it in eas.json, or the build ships an app with no server.');
    }
  }
  if (/sb_secret_|service_role/.test(JSON.stringify(build.env || {}))) {
    fail(`The "${profile}" profile carries a SECRET key.`,
      'EXPO_PUBLIC_* is inlined into the bundle every phone gets. Remove it.');
  }
}

/* ── the assets app.json names ───────────────────────────────────────────── */

const assets = [
  ['icon', appJson.expo.icon],
  ['splash', appJson.expo.splash?.image],
  ['adaptive icon', appJson.expo.android?.adaptiveIcon?.foregroundImage],
];
for (const [what, relative] of assets) {
  if (!relative) { fail(`app.json names no ${what}.`, 'Add it, then run make-icons.mjs.'); continue; }
  const path = join(appRoot, relative);
  if (!existsSync(path)) {
    fail(`The ${what} (${relative}) does not exist.`, 'Run `node scripts/make-icons.mjs`.');
    continue;
  }
  const png = readFileSync(path);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), colorType = png[25];
  if (width !== 1024 || height !== 1024) {
    fail(`The ${what} is ${width}x${height}.`, 'It must be 1024x1024. Run make-icons.mjs.');
  }
  /* Colour type 6 is RGBA. App Store Connect rejects an icon that merely HAS
     the channel, opaque or not — so this one is checked and the other two are
     deliberately left alone. */
  if (what === 'icon' && colorType !== 2) {
    fail('The app icon has an alpha channel.',
      'App Store Connect rejects that. Run make-icons.mjs, which writes RGB.');
  }
}

/* ── the shared package, which lives outside this app ────────────────────── */

const shared = join(repoRoot, 'packages', 'junk-api', 'src', 'index.ts');
if (!existsSync(shared)) {
  fail('packages/junk-api is missing.', 'The app cannot resolve @blackphoenix/junk-api without it.');
}

const metro = read('metro.config.js');
for (const [needle, why] of [
  ['watchFolders', 'Metro will not look above this app and the import resolves to nothing.'],
  ['extraNodeModules', 'the bare specifier @blackphoenix/junk-api will not resolve.'],
  ['disableHierarchicalLookup', "the app may pick up the website's React — two copies is the Invalid hook call crash."],
]) {
  if (!metro.includes(needle)) fail(`metro.config.js has no ${needle}.`, `Without it ${why}`);
}

/*
 * EAS archives from the GIT ROOT, which is what carries packages/ up with the
 * app — so the root .easignore must not exclude it.
 */
const easIgnore = join(repoRoot, '.easignore');
if (existsSync(easIgnore)) {
  const lines = readFileSync(easIgnore, 'utf8').split('\n')
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const excludesShared = lines.some((l) => /^packages\/?$|^packages\/junk-api/.test(l));
  if (excludesShared) {
    fail('.easignore excludes packages/.', 'The build would upload an app whose shared code is missing.');
  }
  notes.push(`.easignore is in force, ${lines.length} rules — EAS uses it INSTEAD of .gitignore.`);
} else {
  notes.push('No .easignore: the whole repository, website included, is uploaded for each build.');
}

/* ── what still needs a person ───────────────────────────────────────────── */

if (!pkg.dependencies['@supabase/supabase-js']) {
  fail('Sign-in has no Supabase client.', 'npx expo install @supabase/supabase-js');
}

/* ── say it ──────────────────────────────────────────────────────────────── */

for (const note of notes) console.log(`  note: ${note}`);

if (problems.length === 0) {
  console.log('\nReady to build. Nothing checkable from here is missing.');
  console.log('What is left needs accounts rather than code: an Apple Developer');
  console.log('Program membership, and the App Privacy answers for photographs,');
  console.log('an email address and a typed name.\n');
  process.exit(0);
}

console.error(`\n${problems.length} thing${problems.length === 1 ? '' : 's'} would fail a build:\n`);
problems.forEach((p, i) => console.error(`  ${i + 1}. ${p}\n`));
process.exit(1);
