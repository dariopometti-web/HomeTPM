#!/usr/bin/env node
/**
 * Build LOD1 files for Room Presets.
 * Uses @gltf-transform/cli to:
 *   • simplify geometry to ~20% (target 10-15K tris from ~50K)
 *   • compress textures to 512² WebP
 *   • weld duplicate vertices
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PRESETS_DIR = path.join(__dirname, '..', 'assets', '3d', 'presets');
const SIMPLIFY_RATIO = 0.20;
const SIMPLIFY_ERROR = 0.005;
const TEXTURE_SIZE = 512;

function listPresets() {
  return fs.readdirSync(PRESETS_DIR)
    .filter((f) => f.endsWith('.glb') && !f.endsWith('_lod1.glb'));
}

function buildLod(preset) {
  const input = path.join(PRESETS_DIR, preset);
  const output = path.join(PRESETS_DIR, preset.replace('.glb', '_lod1.glb'));
  const inputSize = (fs.statSync(input).size / 1024 / 1024).toFixed(2);
  console.log(`\n=== ${preset} (${inputSize} MB) ===`);
  const cmd = [
    'npx --yes @gltf-transform/cli optimize',
    `"${input}"`, `"${output}"`,
    '--simplify', `--simplify-ratio ${SIMPLIFY_RATIO}`,
    `--simplify-error ${SIMPLIFY_ERROR}`,
    '--weld',
    `--texture-size ${TEXTURE_SIZE}`,
    '--compress meshopt',
  ].join(' ');
  try {
    execSync(cmd, { stdio: 'inherit' });
    const outSize = (fs.statSync(output).size / 1024 / 1024).toFixed(2);
    console.log(`✅ ${path.basename(output)} (${outSize} MB)`);
  } catch (e) {
    console.error(`❌ Failed: ${e.message}`);
  }
}

const presets = listPresets();
console.log(`Found ${presets.length} preset(s): ${presets.join(', ')}`);
for (const p of presets) buildLod(p);
