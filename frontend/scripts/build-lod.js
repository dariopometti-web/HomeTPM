#!/usr/bin/env node
/**
 * Build 3-tier LOD files for Room Presets (Digital Twin V2).
 *
 * Uses @gltf-transform/cli to generate two LOD tiers from each master GLB:
 *   • LOD1 (Room View):  simplify 0.40, textures 1024² — target ~30-50K tris
 *   • LOD2 (Overview):   simplify 0.15, textures 512²  — target ~10-20K tris
 *
 * Master (LOD0) is preserved untouched.
 *
 * Notes on ratios:
 *   Ratios are "not fixed": if visual quality degrades unacceptably, revisit here.
 *   Overview is meant to be viewed from ≥4m distance (Home floorplan level).
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PRESETS_DIR = path.join(__dirname, '..', 'assets', '3d', 'presets');

const TIERS = [
  {
    suffix: '_lod1',
    label: 'LOD1 · Room View',
    simplifyRatio: 0.40,
    simplifyError: 0.005,
    textureSize: 1024,
  },
  {
    suffix: '_lod2',
    label: 'LOD2 · Overview',
    simplifyRatio: 0.15,
    simplifyError: 0.01,
    textureSize: 512,
  },
];

const LOD_SUFFIXES = TIERS.map((t) => t.suffix);

function listMasters() {
  return fs
    .readdirSync(PRESETS_DIR)
    .filter((f) => f.endsWith('.glb') && !LOD_SUFFIXES.some((s) => f.endsWith(`${s}.glb`)));
}

function humanMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function buildTier(masterFile, tier) {
  const input = path.join(PRESETS_DIR, masterFile);
  const output = path.join(PRESETS_DIR, masterFile.replace('.glb', `${tier.suffix}.glb`));
  const inputSize = fs.statSync(input).size;

  console.log(`\n  → ${tier.label}  (ratio ${tier.simplifyRatio}, tex ${tier.textureSize}²)`);

  const cmd = [
    'npx --yes @gltf-transform/cli optimize',
    `"${input}"`,
    `"${output}"`,
    '--simplify',
    `--simplify-ratio ${tier.simplifyRatio}`,
    `--simplify-error ${tier.simplifyError}`,
    '--weld',
    `--texture-size ${tier.textureSize}`,
    '--compress meshopt',
  ].join(' ');

  try {
    execSync(cmd, { stdio: ['inherit', 'pipe', 'inherit'] });
    const outSize = fs.statSync(output).size;
    const reduction = (100 * (1 - outSize / inputSize)).toFixed(1);
    console.log(`    ✅ ${path.basename(output)}  ${humanMB(outSize)}  (-${reduction}%)`);
  } catch (e) {
    console.error(`    ❌ Failed: ${e.message}`);
  }
}

function buildAll(masterFile) {
  const size = fs.statSync(path.join(PRESETS_DIR, masterFile)).size;
  console.log(`\n═══ ${masterFile}  (${humanMB(size)}) ═══`);
  for (const tier of TIERS) buildTier(masterFile, tier);
}

const masters = listMasters();
console.log(`Presets found: ${masters.length} → ${masters.join(', ')}`);
console.log(`LOD tiers: ${TIERS.map((t) => t.label).join('  |  ')}`);
for (const m of masters) buildAll(m);

console.log('\n✨ Done.');
