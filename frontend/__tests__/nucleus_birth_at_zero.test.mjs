/**
 * nucleus_birth_at_zero.test.mjs — Oct 2026 polish v5 regression.
 *
 * Verifies the ABSOLUTE invariant for the Home Intelligence birth
 * sequence: at `igniteT = 0`, EVERY visible element of the Skia
 * nucleus must have opacity/radius = 0.
 *
 * This test re-implements the derived-value worklet math in plain JS
 * so it can be run from node without React Native. It MUST stay in
 * sync with `src/components/HomeIntelligenceSkiaNucleus.tsx`. If the
 * derived-value math there changes, update this test and verify the
 * invariant still holds.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Mirrored from HomeIntelligenceSkiaNucleus.tsx — the gating `sub(a,b,c)`
// is the clamp of `(a-b)/(c-b)` into [0, 1].
function sub(a, b, c) {
  const t = (a - b) / (c - b);
  return Math.max(0, Math.min(1, t));
}

const SIZE = 280;

// Shared values that start at 0 at mount:
const igniteT = 0;
const reactT = 0;
// `pulse` starts at 1 (idle). It's the only shared value that is NOT
// zero at mount, so it does NOT cause any premature visibility by
// itself (every element multiplies pulse by a gated factor).
const pulse = 1;

// ─── MIRRORS OF src/components/HomeIntelligenceSkiaNucleus.tsx ───────────
function sphereProgress() { return sub(igniteT, 0.42, 0.92); }
function coreOuterR()     { return SIZE * 0.19 * sphereProgress() * pulse * (1 + reactT * 0.06); }
function coreMidR()       { return SIZE * 0.12 * sub(igniteT, 0.48, 0.92) * pulse * (1 + reactT * 0.04); }
function coreBrightR()    { return SIZE * 0.07 * sub(igniteT, 0.52, 0.88) * (1 + reactT * 0.08); }
function coreHotR()       { return SIZE * 0.028 * sub(igniteT, 0.46, 0.80) * (1 + reactT * 0.12); }
function haloAlpha()      { return Math.min(0.42, sub(igniteT, 0.52, 0.95) * 0.34 + reactT * 0.06); }
function orbitAlpha()     { return Math.max(0, sub(igniteT, 0.55, 0.90) * 0.90 - sub(igniteT, 0.95, 1.00) * 0.10); }
function particleProgress() { return sub(igniteT, 0.18, 0.52); }
function dustAlpha()      {
  // In OrbitalDust the `visible` factor is clamp((igniteT - 0.65)/0.28).
  // The sinusoidal `blink` modulates visibility but visible gates the
  // product so when visible=0 the final alpha is 0.
  const visible = Math.max(0, Math.min(1, (igniteT - 0.65) / 0.28));
  return visible * 0.85;  // upper bound of the blink envelope
}
function sparkR() {
  const t = igniteT;
  if (t < 0.03 || t > 0.62) return 0;
  if (t < 0.42) return SIZE * 0.014 * (0.55 + sub(t, 0.03, 0.14) * 0.65);
  return SIZE * 0.020 * (0.7 + sub(t, 0.42, 0.52) * 0.5) * (1 - sub(t, 0.56, 0.62));
}
function sparkAlpha() {
  const t = igniteT;
  if (t < 0.00 || t > 0.62) return 0;
  return Math.max(0, sub(t, 0.00, 0.08) * (1 - sub(t, 0.54, 0.62)));
}

// ─── TESTS ────────────────────────────────────────────────────────────────
test('at igniteT=0, EVERY visible element is zero', () => {
  const probes = {
    coreOuterR: coreOuterR(),
    coreMidR: coreMidR(),
    coreBrightR: coreBrightR(),
    coreHotR: coreHotR(),
    haloAlpha: haloAlpha(),
    orbitAlpha: orbitAlpha(),
    particleProgress: particleProgress(),
    dustAlpha: dustAlpha(),
    sparkR: sparkR(),
    sparkAlpha: sparkAlpha(),
  };
  for (const [name, v] of Object.entries(probes)) {
    assert.equal(v, 0, `${name} must be 0 at igniteT=0 (got ${v})`);
  }
});

test('seed phase: at igniteT=0.10, only spark is visible', () => {
  // Simulate t=0.10. All we need is to confirm the elements have the
  // right gating boundaries. We don't re-run the whole file; we just
  // check the gates manually.
  const t = 0.10;
  const vSphereProgress = sub(t, 0.42, 0.92);
  const vHalo = sub(t, 0.52, 0.95);
  const vOrbit = sub(t, 0.55, 0.90);
  const vDust = Math.max(0, Math.min(1, (t - 0.65) / 0.28));
  const vSpark = sub(t, 0.00, 0.08);
  assert.equal(vSphereProgress, 0, 'core must be invisible at t=0.10');
  assert.equal(vHalo, 0, 'halo must be invisible at t=0.10');
  assert.equal(vOrbit, 0, 'orbit must be invisible at t=0.10');
  assert.equal(vDust, 0, 'dust must be invisible at t=0.10');
  assert.ok(vSpark > 0, `spark must be visible at t=0.10 (got ${vSpark})`);
});

test('convergence phase: at igniteT=0.30, particles converging, no core yet', () => {
  const t = 0.30;
  assert.ok(sub(t, 0.18, 0.52) > 0, 'particles converging');
  assert.equal(sub(t, 0.42, 0.92), 0, 'core must be invisible at t=0.30');
  assert.equal(sub(t, 0.52, 0.95), 0, 'halo must be invisible at t=0.30');
  assert.equal(sub(t, 0.55, 0.90), 0, 'orbit must be invisible at t=0.30');
});

test('sphere phase: at igniteT=0.60, core & halo visible, orbit just appearing', () => {
  const t = 0.60;
  assert.ok(sub(t, 0.42, 0.92) > 0, 'core visible');
  assert.ok(sub(t, 0.52, 0.95) > 0, 'halo visible');
  assert.ok(sub(t, 0.55, 0.90) > 0, 'orbit visible');
  assert.equal(Math.max(0, Math.min(1, (t - 0.65) / 0.28)), 0, 'dust still invisible');
});

test('final phase: at igniteT=1.0, everything is at full presence', () => {
  const t = 1.0;
  assert.ok(sub(t, 0.42, 0.92) === 1);
  assert.ok(sub(t, 0.52, 0.95) === 1);
  assert.ok(sub(t, 0.55, 0.90) === 1);
  assert.ok(Math.max(0, Math.min(1, (t - 0.65) / 0.28)) === 1);
});
