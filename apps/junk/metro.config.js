/**
 * Metro has to be told the shared package exists, because it is OUTSIDE this app.
 *
 * `packages/junk-api` is the junk pricer's wire contract and lives at the
 * repository root, which is above this app's folder. Metro does not follow
 * anything above its project root by default, so without `watchFolders` the
 * import resolves to nothing and the only symptom is a red screen at startup.
 *
 * WHY THE APP IS NOT A WORKSPACE PROJECT
 *
 * `pnpm install` at the repository root installs every workspace project. Put
 * Expo and React Native in that workspace and a ~1GB install lands on the
 * Vercel builder — which already runs out of memory on this app's sourcemaps —
 * on the critical path of every website deploy. So `pnpm-workspace.yaml`
 * deliberately omits `apps/*`, this app installs itself, and the shared package
 * is reached by path. That is what the two lines below are for.
 *
 * The package is plain TypeScript with no dependencies and no build step, so
 * pointing at its source is all that is needed; there is nothing to compile
 * first and nothing to keep in step.
 */
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

/* Metro may read from the shared package as well as from this app. */
config.watchFolders = [path.resolve(repoRoot, 'packages')];

/*
 * Look in this app's own node_modules FIRST.
 *
 * The repository root has its own install for the website, and two copies of
 * React in one bundle is the "Invalid hook call" crash — which gets blamed on
 * the app's own code every time. Putting this app's directory at the front of
 * the search order is what keeps the app on its own React (19.1.0, installed
 * here).
 *
 * `disableHierarchicalLookup` WAS SET HERE AND HAD TO COME OUT — 2026-12-20.
 *
 * It looked like the thorough version of the same idea: stop Metro walking up
 * the tree at all. It also stops Metro walking DOWN into a package's own
 * nested dependencies, and npm nests rather than hoists plenty of them. The
 * first real `expo start` failed on exactly that:
 *
 *   Unable to resolve module expo-asset from node_modules/expo/src/Expo.fx.tsx
 *
 * because `expo-asset` lives at `node_modules/expo/node_modules/expo-asset`
 * and the walk that finds it was the walk I had switched off. The app could
 * not start at all. `nodeModulesPaths` alone gives the protection that was
 * actually wanted — this directory is searched first — without breaking
 * ordinary resolution.
 */
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

/*
 * The shared package is reached by its own name, not by a relative path, so the
 * import reads the same here as it would from the website. This mapping is the
 * ONLY mechanism that resolves it — deliberately not a Babel alias as well,
 * because two mechanisms for one specifier is two things that can disagree.
 */
config.resolver.extraNodeModules = {
  '@blackphoenix/junk-api': path.resolve(repoRoot, 'packages/junk-api'),
};

module.exports = config;
