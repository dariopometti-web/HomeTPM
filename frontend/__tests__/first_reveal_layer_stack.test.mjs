/**
 * first_reveal_layer_stack.test.mjs — Oct 2026 polish v10 regression.
 *
 * TestFlight 172 failure: the First Reveal rendered a fully opaque dark
 * surface that was INTERACTIVE (a tap dismissed it) but completely
 * INVISIBLE (no seed, no nucleus, no narrative, no Signal Field, no
 * Skip control). The root cause was a React Native stacking-order
 * conflict:
 *
 *   home.tsx holding backdrop: zIndex: 500, pointerEvents: 'none'
 *   HomeIntelligencePresence:  NO zIndex, pointerEvents: 'box-none'
 *
 * In RN, an explicit zIndex on one sibling can promote its paint order
 * above a later sibling with no zIndex. The holding backdrop was
 * therefore painted ON TOP of the Presence (hiding every visual) while
 * `pointerEvents="none"` let taps fall through to the Presence's
 * dismiss Pressable BELOW. This test parses the Home layout source and
 * guarantees the invariant that fixes the layering: the Presence's
 * wrapping shell must have a strictly higher zIndex than the holding
 * backdrop AND must set `pointerEvents="box-none"` so children can
 * still catch gestures.
 *
 * We rely on source inspection (not component mounting) because the
 * Presence pulls in native-only modules (Skia, Reanimated, BlurView)
 * that cannot run under plain Node. The regression surface we want to
 * lock in is purely declarative, so a source audit is the right level.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOME = readFileSync(
  resolve(__dirname, '..', 'app', '(tabs)', 'home.tsx'),
  'utf8',
);

test('home.tsx: holding backdrop zIndex is strictly below the Presence shell', () => {
  // Extract every testID="first-reveal-backdrop" <View> and verify
  // its zIndex. There should be exactly one such block.
  const bdMatches = [...HOME.matchAll(/testID="first-reveal-backdrop"[\s\S]*?zIndex:\s*(\d+)/g)];
  assert.equal(bdMatches.length, 1, 'exactly one holding backdrop should carry the testID');
  const backdropZ = Number(bdMatches[0][1]);
  assert.ok(backdropZ > 0, 'holding backdrop must have a positive zIndex');

  // Find the Presence wrapper's zIndex — the View that CONTAINS the
  // `<HomeIntelligencePresence` tag.
  const presenceWrapMatch = HOME.match(
    /zIndex:\s*(\d+)[\s\S]*?<HomeIntelligencePresence/,
  );
  assert.ok(presenceWrapMatch, 'HomeIntelligencePresence must be wrapped in a zIndex-carrying View');
  const presenceZ = Number(presenceWrapMatch[1]);

  // THE invariant: presence > backdrop. Anything else and the backdrop
  // obscures the Presence (TestFlight 172 bug).
  assert.ok(
    presenceZ > backdropZ,
    `Presence zIndex (${presenceZ}) MUST be strictly greater than holding backdrop zIndex (${backdropZ})`,
  );
});

test('home.tsx: holding backdrop uses pointerEvents="none"', () => {
  // Confirms taps can still reach the Presence even if the backdrop
  // is painted below. If someone switches this to "auto" the Presence
  // becomes un-tappable through the (correctly-stacked) backdrop.
  const m = HOME.match(/pointerEvents="none"[\s\S]{0,120}testID="first-reveal-backdrop"/)
         || HOME.match(/testID="first-reveal-backdrop"[\s\S]{0,120}pointerEvents="none"/);
  assert.ok(m, 'holding backdrop must declare pointerEvents="none"');
});

test('home.tsx: Presence wrapper uses pointerEvents="box-none"', () => {
  // "box-none" means: the wrapper itself ignores touches, but its
  // children (nucleus Pressable, Skip control, etc.) can still catch
  // them. Any other value either steals all taps (none) or blocks
  // children (auto on an invisible shell is still a dead zone).
  const m = HOME.match(/pointerEvents="box-none"[\s\S]{0,220}<HomeIntelligencePresence/);
  assert.ok(m, 'Presence wrapper must declare pointerEvents="box-none"');
});

test('home.tsx: Presence wrapper is absolutely positioned full-screen', () => {
  // The wrapper must fill the viewport so the Presence can lay out
  // relative to real screen bounds, not relative to the ScrollView.
  const seg = HOME.match(/pointerEvents="box-none"[\s\S]{0,320}<HomeIntelligencePresence/);
  assert.ok(seg, 'wrapper must precede the Presence tag');
  const styleBlock = seg[0];
  assert.ok(/position:\s*['"]absolute['"]/.test(styleBlock), 'wrapper must be position:absolute');
  assert.ok(/top:\s*0/.test(styleBlock), 'wrapper must set top:0');
  assert.ok(/left:\s*0/.test(styleBlock), 'wrapper must set left:0');
  assert.ok(/right:\s*0/.test(styleBlock), 'wrapper must set right:0');
  assert.ok(/bottom:\s*0/.test(styleBlock), 'wrapper must set bottom:0');
});

test('home.tsx: origin uses the canonical {x, y, size} field names', () => {
  // Regression against the TestFlight 171 "nucleus already formed"
  // bug: `{cx, cy, r}` produced origin.size === undefined and nScale
  // became NaN, which Reanimated interpreted as "no transform",
  // mounting the nucleus wrap at full size centred on-screen without
  // the scale-up transition.
  const originBlock = HOME.match(/const origin:\s*NucleusOrigin\s*=\s*\{[^}]+\}/);
  assert.ok(originBlock, 'origin literal must exist');
  const literal = originBlock[0];
  assert.ok(/\bx:\s*\S/.test(literal), 'origin literal must use `x:`');
  assert.ok(/\by:\s*\S/.test(literal), 'origin literal must use `y:`');
  assert.ok(/\bsize:\s*\S/.test(literal), 'origin literal must use `size:`');
  // Explicitly reject the previous shape so the regression cannot
  // recur silently.
  assert.ok(!/\bcx:/.test(literal), 'origin must NOT use the legacy `cx:` field');
  assert.ok(!/\bcy:/.test(literal), 'origin must NOT use the legacy `cy:` field');
  assert.ok(!/\br:\s*\d/.test(literal), 'origin must NOT use the legacy `r:` field');
});
