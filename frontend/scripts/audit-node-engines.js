#!/usr/bin/env node
/**
 * Audit ALL installed packages in node_modules for engines.node incompatibility with Node 20.19.4
 *
 * Prints:
 *  - Every package where engines.node cannot be satisfied by 20.19.4
 *  - Groups by root package name to easily spot duplicates
 *  - Exits with code 1 if any incompatibility is found
 */
const fs = require('fs');
const path = require('path');
const semver = require('semver');

const TARGET_NODE = '20.19.4';
const ROOT = path.resolve(__dirname, '..', 'node_modules');

const incompatible = [];
const failedParse = [];
let scanned = 0;

function walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith('@')) {
      walk(full); // scoped packages
      continue;
    }
    const pkgPath = path.join(full, 'package.json');
    if (fs.existsSync(pkgPath)) {
      scanned++;
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const engineNode = pkg.engines && pkg.engines.node;
        if (engineNode && typeof engineNode === 'string') {
          // Cleanup: some packages put weird prefixes like "^" without version - guard
          let ok = false;
          try {
            ok = semver.satisfies(TARGET_NODE, engineNode, { includePrerelease: true });
          } catch (e) {
            failedParse.push({ name: pkg.name, version: pkg.version, engineNode, path: pkgPath });
            continue;
          }
          if (!ok) {
            incompatible.push({
              name: pkg.name || entry.name,
              version: pkg.version || 'unknown',
              engineNode,
              path: pkgPath.replace(ROOT + path.sep, ''),
            });
          }
        }
      } catch (e) {
        // Ignore malformed
      }
    }
    // Recurse into nested node_modules
    const nested = path.join(full, 'node_modules');
    if (fs.existsSync(nested)) walk(nested);
  }
}

walk(ROOT);

console.log(`\n=== Node Engine Audit ===`);
console.log(`Target Node runtime: ${TARGET_NODE}`);
console.log(`Packages scanned:    ${scanned}`);
console.log(`Incompatible found:  ${incompatible.length}`);
console.log(`Parse failures:      ${failedParse.length}\n`);

if (incompatible.length) {
  // Group by name+version for readability
  const grouped = new Map();
  for (const p of incompatible) {
    const key = `${p.name}@${p.version} :: engines.node="${p.engineNode}"`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(p.path);
  }
  console.log('--- INCOMPATIBLE PACKAGES ---');
  for (const [key, paths] of grouped.entries()) {
    console.log(`\n  ${key}`);
    for (const p of paths) console.log(`      • ${p}`);
  }
} else {
  console.log('✅ No incompatibilities detected. All installed packages accept Node 20.19.4.');
}

if (failedParse.length) {
  console.log('\n--- PARSE FAILURES (semver could not evaluate) ---');
  for (const p of failedParse) {
    console.log(`  ${p.name}@${p.version} engines.node="${p.engineNode}" (${p.path})`);
  }
}

process.exit(incompatible.length ? 1 : 0);
