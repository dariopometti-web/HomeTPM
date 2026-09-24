/**
 * Digital Home V3 · asset catalog geometric validation report.
 *
 * Runs `validateVariant` against every real asset in the runtime
 * catalog and prints a PASS/FAIL table plus a summary. Non-conformant
 * assets are the reason floor rhombi do not tile visually — the
 * placement engine is unaffected because the canonical floor polygon
 * is derived from the grid alone.
 *
 * Usage:  cd /app/frontend && npx tsx src/v3/tests/assetValidation.report.ts
 */

/* eslint-disable no-console */
import { VARIANT_CATALOG } from "../domain/catalog";
import { validateVariant } from "../domain/validateAssets";

console.log("\n▶ Digital Home V3 · asset catalog geometric validation\n");
console.log("  variantId                    cellsW×L  status   maxErrPx");
console.log("  ───────────────────────────  ────────  ───────  ────────");
let pass = 0, fail = 0;
for (const id of Object.keys(VARIANT_CATALOG)) {
  const v = VARIANT_CATALOG[id];
  const r = validateVariant(v);
  const status = r.valid ? "PASS ✓" : "FAIL ✗";
  console.log(`  ${id.padEnd(28)} ${(v.cellsW+"×"+v.cellsL).padEnd(9)} ${status.padEnd(8)} ${r.maxErrorPx.toFixed(1).padStart(7)}`);
  if (r.valid) pass++; else fail++;
}
console.log("  ───────────────────────────────────────────────────────");
console.log(`  Summary: ${pass} PASS · ${fail} FAIL  (tolerance 6 px)`);
console.log(`\n  ⚠ Non-conformant assets are perspective-corrected at render`);
console.log(`  time via 4-corner homography (matrix3d on web). The floor`);
console.log(`  polygon is drawn separately from the grid coords and is`);
console.log(`  ALWAYS pixel-exact regardless of asset conformance.\n`);
