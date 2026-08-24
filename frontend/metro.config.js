// metro.config.js
const { getDefaultConfig } = require("expo/metro-config");
const path = require('path');
const { FileStore } = require('metro-cache');

const config = getDefaultConfig(__dirname);

// Iter 39 — Digital Twin V2 POC needs Metro to bundle .glb/.gltf files as
// static assets so `require('@/assets/3d/kitchen/xxx.glb')` returns a valid
// URI usable by three.js GLTFLoader via expo-asset.
config.resolver.assetExts = [
  ...config.resolver.assetExts.filter((e) => e !== 'glb' && e !== 'gltf' && e !== 'bin' && e !== 'hdr'),
  'glb', 'gltf', 'bin',
  // Twin V2 (Block B): bundled HDR for PBR/IBL. Poly Haven studio_neutral_512.hdr
  // (~403 KB) is loaded via THREE.RGBELoader → PMREM → cached envMap.
  'hdr',
];

// ─── Twin V2 — Production bundle (S5, June 2026) ─────────────────────
// The Metro empty-shim that previously excluded `three` / `@react-three/*` /
// `src/twin3d/*` from production has been REMOVED as of Session 5. The
// original blocker (missing `@babel/plugin-transform-class-static-block` in
// EAS Cloud Build) is now satisfied by babel-preset-expo ≥ 54.0.11 which
// pulls that plugin as a direct dependency.
//
// Rollback:
//   If a production bundle regresses due to `three` static class blocks or
//   any other Twin V2 module, revert this file to the tag
//   `checkpoint-s5-start` (git checkout checkpoint-s5-start -- metro.config.js)
//   and rebuild.
//
// The `app/dev/*` route guard (`app/dev/_layout.tsx`) is retained: users
// only ever enter the twin through `/twin` (feature-flagged in
// `src/twin-feature-flag.ts`). The DEV routes remain reachable in local
// development for testing agents but are hidden from the production UI.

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
