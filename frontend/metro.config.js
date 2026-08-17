// metro.config.js
const { getDefaultConfig } = require("expo/metro-config");
const path = require('path');
const { FileStore } = require('metro-cache');

const config = getDefaultConfig(__dirname);

// Iter 39 — Digital Twin V2 POC needs Metro to bundle .glb/.gltf files as
// static assets so `require('@/assets/3d/kitchen/xxx.glb')` returns a valid
// URI usable by three.js GLTFLoader via expo-asset.
config.resolver.assetExts = [
  ...config.resolver.assetExts.filter((e) => e !== 'glb' && e !== 'gltf' && e !== 'bin'),
  'glb', 'gltf', 'bin',
];

// ─── Iter 53 — Twin V2 production-bundle exclusion ─────────────────────
// Root cause: Expo Router file-based routing statically bundles every
// `.tsx` under `app/` — including `app/dev/twin-3d-*.tsx` which import
// `three`, `@react-three/fiber`, `@react-three/drei`. `three.cjs` uses
// `static { … }` class blocks (ES2022) which the EAS Cloud Build babel
// toolchain does NOT transform → iOS/Android export fails.
//
// Solution: in PRODUCTION builds (EAS export), replace `three`,
// `@react-three/*` and `src/twin3d/*` imports with an empty module.
// The DEV routes still exist in the bundle (Expo Router requires them
// for its route manifest) but their `THREE` reference is `{}` → they
// never execute in production (no UI navigation reaches them).
// In DEV mode (`expo start`, `expo export --dev`) nothing changes.
//
// ⚠️  TODO(TWIN_V2_PRODUCTION): TEMPORARY WORKAROUND — REMOVE WHEN DIGITAL
// TWIN V2 IS PROMOTED FROM DEV TO A PRODUCTION FEATURE.
//
// This exclusion exists ONLY because Twin V2 is currently DEV-only and
// must not ship in the Build 127 public release. It is NOT a permanent
// architecture decision — do NOT rely on it long-term.
//
// Before removing this block (i.e. when Twin V2 goes live), you MUST:
//   1. Verify Expo/Metro/Babel toolchain compatibility with the current
//      `three` release (as of iter53: three@0.180.0 uses ES2022 static
//      class blocks). EAS Cloud Build's `babel-preset-expo` version at
//      publish time must include `@babel/plugin-transform-class-static-block`
//      (or three must be downgraded — the former is preferred).
//   2. Run a full EAS build for iOS AND Android on a staging profile and
//      confirm no bundling errors. Do NOT ship without this check.
//   3. Wire `/dev/*` routes (or their production counterparts) to actual
//      UI navigation surfaces so they are user-reachable.
//   4. Remove the `app/dev/_layout.tsx` production redirect (or gate it
//      appropriately if `/dev/*` remains dev-only while other Twin V2
//      routes go to production).
//   5. Update `/app/frontend/src/twin3d/HOME_COMPOSITION_POC_iter52.md`
//      and any related docs to reflect the promotion.
//
// Search for `TODO(TWIN_V2_PRODUCTION)` across the repo to find every
// call-site that needs review at that point.
const IS_PROD_BUILD =
  process.env.NODE_ENV === 'production' ||
  process.env.EAS_BUILD === 'true' ||
  process.env.EAS_BUILD_PROFILE === 'production';

if (IS_PROD_BUILD) {
  const originalResolveRequest = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    // TODO(TWIN_V2_PRODUCTION): the empty-shim below is the temporary
    // workaround described above. When Twin V2 is promoted, replace this
    // resolver with a real production import chain (or delete it) and
    // re-verify EAS build compatibility as documented in the block above.
    // Match `three`, `three/*`, `@react-three/fiber`, `@react-three/drei`
    // (including deep imports like `three/examples/jsm/...`).
    if (
      moduleName === 'three' ||
      moduleName.startsWith('three/') ||
      moduleName.startsWith('@react-three/')
    ) {
      return { type: 'empty' };
    }
    // Twin V2 internal modules — never needed in production surface.
    if (
      moduleName.startsWith('@/src/twin3d/') ||
      moduleName.includes('/src/twin3d/')
    ) {
      return { type: 'empty' };
    }
    if (originalResolveRequest) {
      return originalResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  };
  // Signal chosen path to EAS logs.
  // eslint-disable-next-line no-console
  console.log('[metro] iter53 · Twin V2 excluded from production bundle (TODO(TWIN_V2_PRODUCTION))');
}

// Use a stable on-disk store (shared across web/android)
const root = process.env.METRO_CACHE_ROOT || path.join(__dirname, '.metro-cache');
config.cacheStores = [
  new FileStore({ root: path.join(root, 'cache') }),
];


// // Exclude unnecessary directories from file watching
// config.watchFolders = [__dirname];
// config.resolver.blacklistRE = /(.*)\/(__tests__|android|ios|build|dist|.git|node_modules\/.*\/android|node_modules\/.*\/ios|node_modules\/.*\/windows|node_modules\/.*\/macos)(\/.*)?$/;

// // Alternative: use a more aggressive exclusion pattern
// config.resolver.blacklistRE = /node_modules\/.*\/(android|ios|windows|macos|__tests__|\.git|.*\.android\.js|.*\.ios\.js)$/;

// Reduce the number of workers to decrease resource usage
config.maxWorkers = 2;

module.exports = config;
