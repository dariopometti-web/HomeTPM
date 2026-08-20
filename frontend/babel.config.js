/**
 * Babel configuration — HomeTPM (Expo SDK 54).
 *
 * Why this file exists (S6, June 2026):
 *   The EAS Cloud Build image `eas-builder-base:2026080502` bundles a Babel
 *   toolchain that does NOT auto-apply `@babel/plugin-transform-class-static-block`
 *   even though `babel-preset-expo@54.0.11` declares it as a dependency.
 *   Without this plugin, `three@0.180.0` (which uses ES2022 `static { … }`
 *   initialisation blocks in `three.cjs`) fails to bundle:
 *
 *     SyntaxError: Static class blocks are not enabled. Please add
 *     `@babel/plugin-transform-class-static-block` to your configuration.
 *
 *   Adding the plugin at the ROOT plugins level forces it to be applied to
 *   the whole tree — including `node_modules/three` — regardless of what
 *   `babel-preset-expo` internally decides.
 *
 * DO NOT REMOVE unless you first verify that:
 *   1. The EAS builder image applies the plugin natively.
 *   2. `three` releases a build that no longer uses static class blocks
 *      OR the Metro/Hermes toolchain adds native support for them.
 *
 * Also: the `api.cache(true)` line is REQUIRED. Without it, Metro re-parses
 * this file on every bundle → ~30 % slower cold builds.
 */
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: [
      // Digital Twin V2 (three.js + @react-three/*) — see file header.
      '@babel/plugin-transform-class-static-block',
    ],
  };
};
