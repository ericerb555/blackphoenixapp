/* Expo's preset and nothing else. The shared package is resolved by Metro —
   see `resolver.extraNodeModules` in metro.config.js — rather than by a Babel
   alias, so there is one mechanism to understand instead of two that can
   disagree. */
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};
