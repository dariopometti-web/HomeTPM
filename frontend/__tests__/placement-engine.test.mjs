/**
 * Unit tests for the pure placement engine (iter 36).
 *
 * Verified invariants (backend contract mirror):
 *   INV-1  0 <= gx <= 100
 *   INV-2  0 <= gy <= 100
 *   INV-3  w === 1 && h === 1
 *   INV-4  no two placements share the same (gx, gy)
 *
 * Guarantee for the fix:
 *   • Adding ANY number of rooms to a composition anchored at (0,0)
 *     NEVER produces gx<0 or gy<0 (the previous BFS bug that caused
 *     the "422 on save" and the "in-corner" visual glitch).
 *   • When the frontier is depleted the spiral scan returns a valid
 *     cell — no overlap on (0,0).
 *
 * Run:
 *   node --experimental-strip-types /app/frontend/__tests__/placement-engine.test.mjs
 */
import { placeMissingRooms, validatePlacements, sanitisePlacement, spiralFreeCell, MAX_COORD }
  from '../src/twin/placement-engine.ts';
import assert from 'node:assert/strict';

const GREEN = '\x1b[92m✓\x1b[0m';
const RED = '\x1b[91m✗\x1b[0m';
let passed = 0, failed = 0;
async function t(name, fn) {
  try { await fn(); console.log(`${GREEN} ${name}`); passed++; }
  catch (e) { console.log(`${RED} ${name}\n    ${e.message}`); failed++; }
}

const mkP = (id, gx, gy) => ({ room_id: id, gx, gy, w: 1, h: 1, rotation: 0 });

// ── INV: sanitisePlacement clamps out-of-range values ────────────────────
await t('sanitisePlacement clamps negatives and out-of-range', async () => {
  const s = sanitisePlacement({ room_id: 'x', gx: -5, gy: -1, w: 3, h: 4, rotation: 45 });
  assert.equal(s.gx, 0);
  assert.equal(s.gy, 0);
  assert.equal(s.w, 1);
  assert.equal(s.h, 1);
  assert.equal(s.rotation, 0);
  const s2 = sanitisePlacement({ room_id: 'x', gx: 250, gy: 999, w: 1, h: 1, rotation: 90 });
  assert.equal(s2.gx, MAX_COORD);
  assert.equal(s2.gy, MAX_COORD);
});

// ── S-2: 1 fresh room on top of a single-cell silhouette ──────────────────
await t('S-2: existing (0,0) + add 1 → placed at (1,0)/(0,1)/similar in-bounds', async () => {
  const kept = [mkP('r0', 0, 0)];
  const out = placeMissingRooms(kept, [{ id: 'r1' }]);
  assert.equal(out.length, 2);
  const r1 = out.find(p => p.room_id === 'r1');
  assert.ok(r1.gx >= 0 && r1.gy >= 0, `r1 negative coord: ${r1.gx},${r1.gy}`);
  assert.ok(!(r1.gx === 0 && r1.gy === 0), `r1 overlapped r0`);
  const errs = validatePlacements(out);
  assert.equal(errs.length, 0, `validation errors: ${errs.join(', ')}`);
});

// ── S-3: 4 rooms in a 2x2 → add 5th anywhere adjacent, not overlapping ────
await t('S-3: 2x2 block + add 5 rooms → all valid', async () => {
  const kept = [mkP('r0', 0, 0), mkP('r1', 1, 0), mkP('r2', 0, 1), mkP('r3', 1, 1)];
  const out = placeMissingRooms(kept, ['r4', 'r5', 'r6', 'r7', 'r8'].map(id => ({ id })));
  assert.equal(out.length, 9);
  const errs = validatePlacements(out);
  assert.equal(errs.length, 0, `validation errors: ${errs.join(', ')}`);
});

// ── S-4: guarantee no negative coord ever leaks ─────────────────────────
await t('S-4: 100 rooms into an anchor at (0,0) → NEVER negative', async () => {
  const kept = [mkP('r0', 0, 0)];
  const missing = Array.from({ length: 99 }, (_, i) => ({ id: `r${i + 1}` }));
  const out = placeMissingRooms(kept, missing);
  assert.equal(out.length, 100);
  for (const p of out) {
    assert.ok(p.gx >= 0, `neg gx for ${p.room_id}: ${p.gx}`);
    assert.ok(p.gy >= 0, `neg gy for ${p.room_id}: ${p.gy}`);
  }
  const errs = validatePlacements(out);
  assert.equal(errs.length, 0, errs.join(', '));
});

// ── S-5: silhouette pinned at (0,0) with entire quadrant on the -x side
//        would previously produce gx=-1. Now blocked.
await t('S-5: silhouette anchored at origin never emits negative frontier', async () => {
  const kept = [mkP('r0', 0, 5), mkP('r1', 0, 4), mkP('r2', 0, 3)];
  const out = placeMissingRooms(kept, [{ id: 'r3' }, { id: 'r4' }, { id: 'r5' }]);
  for (const p of out) {
    assert.ok(p.gx >= 0 && p.gy >= 0, `neg coord in ${JSON.stringify(p)}`);
  }
  const errs = validatePlacements(out);
  assert.equal(errs.length, 0, errs.join(', '));
});

// ── S-6: dense compact 10x10 block + 1 more → in-bounds ──────────────────
await t('S-6: 10x10 block + 1 more room → in-bounds, no overlap', async () => {
  const kept = [];
  for (let y = 0; y < 10; y++)
    for (let x = 0; x < 10; x++)
      kept.push(mkP(`r${y * 10 + x}`, x, y));
  const out = placeMissingRooms(kept, [{ id: 'rn' }]);
  assert.equal(out.length, 101);
  const errs = validatePlacements(out);
  assert.equal(errs.length, 0, errs.join(', '));
});

// ── S-7: spiralFreeCell returns a valid cell around an occupied anchor ──
await t('S-7: spiralFreeCell finds a valid neighbor cell', async () => {
  const occupied = new Set(['5,5']);
  const c = spiralFreeCell(5, 5, occupied);
  assert.ok(c.gx >= 0 && c.gy >= 0);
  assert.ok(!occupied.has(`${c.gx},${c.gy}`));
});

// ── S-8: spiralFreeCell clamps negative anchors ───────────────────────
await t('S-8: spiralFreeCell clamps negative anchor to (0,0)', async () => {
  const c = spiralFreeCell(-10, -10, new Set());
  assert.equal(c.gx, 0);
  assert.equal(c.gy, 0);
});

// ── S-9: validatePlacements catches negative + overlap + non-unit ─────
await t('S-9: validatePlacements catches malformed inputs', async () => {
  const errs = validatePlacements([
    mkP('a', -1, 0),           // neg
    mkP('b', 5, 5),
    mkP('c', 5, 5),            // overlap
    { room_id: 'd', gx: 3, gy: 3, w: 2, h: 2, rotation: 0 }, // non-unit
    { room_id: 'e', gx: 500, gy: 3, w: 1, h: 1, rotation: 0 }, // out of range
  ]);
  assert.ok(errs.length >= 4, `expected multiple errors, got ${errs.length}: ${errs.join('; ')}`);
});

// ── Property test: 200 random compositions → always valid ──────────────
await t('property: 200 random compositions → validatePlacements empty', async () => {
  for (let trial = 0; trial < 200; trial++) {
    const nExisting = Math.floor(Math.random() * 30);
    const nMissing = Math.floor(Math.random() * 20) + 1;
    const seen = new Set();
    const kept = [];
    for (let i = 0; i < nExisting; i++) {
      const gx = Math.floor(Math.random() * 20);
      const gy = Math.floor(Math.random() * 20);
      const k = `${gx},${gy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      kept.push(mkP(`r${i}`, gx, gy));
    }
    const missing = Array.from({ length: nMissing }, (_, i) => ({ id: `m${i}` }));
    const out = placeMissingRooms(kept, missing);
    const errs = validatePlacements(out);
    assert.equal(errs.length, 0, `trial ${trial}: ${errs.join(', ')}`);
  }
});

console.log(`\n${passed}/${passed + failed} placement-engine tests passed`);
process.exit(failed === 0 ? 0 : 1);
