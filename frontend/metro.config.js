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
const IS_PROD_BUILD =
  process.env.NODE_ENV === 'production' ||
  process.env.EAS_BUILD === 'true' ||
  process.env.EAS_BUILD_PROFILE === 'production';

if (IS_PROD_BUILD) {
  const originalResolveRequest = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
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
  console.log('[metro] iter53 · Twin V2 excluded from production bundle');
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
