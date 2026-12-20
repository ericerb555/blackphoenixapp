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
 * Resolve this app's own dependencies from this app only. Without this Metro
 * would also search the repository root's node_modules, which holds the
 * WEBSITE's React — two copies of React in one bundle is the "Invalid hook
 * call" crash, and it would be blamed on the app's own code.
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
config.resolver.disableHierarchicalLookup = true;

module.exports = config;
