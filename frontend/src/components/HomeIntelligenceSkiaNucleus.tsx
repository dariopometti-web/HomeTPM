/**
 * HomeIntelligenceSkiaNucleus — HomeTPM 1.1 (Jun 2026).
 *
 * The cinematic Home Intelligence core — a true energy orb that is BORN
 * from the orbital graphic the user tapped on the Home. Composed with
 * `@shopify/react-native-skia` for real GPU-accelerated 2D graphics:
 *
 *   • multi-layer RadialGradient spheres with REAL BlurMask bloom
 *   • GPU-rotated Groups (no React re-render per frame)
 *   • swirl "nebula" layers = cross-rotating semi-transparent discs
 *     with heavy Gaussian blur, giving the illusion of volumetric
 *     internal motion
 *   • convergent particles coming from the orbit rings toward the
 *     center during ignition, implying cause→effect (orbits generate
 *     the sphere, not: orbit + sphere added later)
 *   • outer orbital rings keep spinning around the sphere even in the
 *     steady "online/thinking" state
 *
 * The whole activation sequence (phase="activation") plays over ~3.6s.
 * After that we land in the "thinking/online" idle (phase stays "idle"
 * from the parent's point of view, driven here by `igniteT.value===1`).
 *
 * `reduceMotion` collapses the sequence to a short cross-fade and
 * freezes rotations.
 *
 * Scope: visual only. No business logic, no AI, no network calls.
 */
import React, { useEffect, useMemo } from 'react';
import { View, Platform } from 'react-native';
import {
  Canvas,
  Group,
  Circle,
  RadialGradient,
  BlurMask,
  Path,
  vec,
  Mask,
} from '@shopify/react-native-skia';
import {
  useSharedValue,
  useDerivedValue,
  withTiming,
  withRepeat,
  withSequence,
  withDelay,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import HomeIntelligenceWebNucleus from './HomeIntelligenceWebNucleus';

export type NucleusPhase = 'activation' | 'thinking' | 'reacting';

type Props = {
  size: number;
  /** Drives the sequence. `activation` → single-shot ignition. `thinking`
   * → steady alive breathing. `reacting` → one short bloom amplification
   * when real data arrives. */
  phase: NucleusPhase;
  reduceMotion: boolean;
  /** Brand green. We derive the full palette inside the component so
   * the orb reads correctly across light/dark themes. */
  brandColor: string;
  /** BIRTH MODE (Jun 2026 polish v3) — when true the activation sequence
   * is choreographed as a visible BIRTH: a seed pulses, convergent
   * particles arrive, THEN the orbit rings fade in, THEN the halo
   * swells to final. The normal (non-first-reveal) activation keeps
   * the previous rhythm so re-taps feel snappier. Default false. */
  isFirstReveal?: boolean;
  /** Fires when the activation sequence has fully landed in the stable
   * "online" state. Lets the parent reveal textual content. */
  onActivationComplete?: () => void;
};

// Simple helper — hex color + alpha float (0..1) → rgba() string
// (Skia Color accepts standard CSS strings so we stay portable).
function withAlpha(hex: string, a: number): string {
  // Supports #rrggbb or #RRGGBB. Fallback: pass through if already rgba.
  if (!hex.startsWith('#') || hex.length !== 7) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${a})`;
}

export default function HomeIntelligenceSkiaNucleus(props: Props) {
  // Web preview fallback — @shopify/react-native-skia relies on
  // canvaskit-wasm which does not initialize synchronously in the
  // browser. We render a lightweight SVG stand-in so the overlay
  // keeps rendering during web preview. On iOS/Android native the
  // full Skia cinematic experience is used.
  if (Platform.OS === 'web') {
    return <HomeIntelligenceWebNucleus {...props} />;
  }
  return <NativeSkiaNucleus {...props} />;
}

function NativeSkiaNucleus({
  size,
  phase,
  reduceMotion,
  brandColor,
  isFirstReveal = false,
  onActivationComplete,
}: Props) {
  const cx = size / 2;
  const cy = size / 2;
  // React state — flips to false once activation is done, so the
  // activation-only FX (convergent particles, ignition spark, energy
  // filaments) are no longer rendered. Thinking phase keeps only
  // dust + waves + core, which is far cheaper on the GPU.
  const [activationFxVisible, setActivationFxVisible] = React.useState(true);

  // --- Shared values -------------------------------------------------------
  // `igniteT` 0→1 governs the activation sequence timing.
  // `rotT`    continuous rotation driver (0→360 looping).
  // `swirlT`  continuous counter-rotation for the internal nebula layers.
  // `fastT`   fast rotation for the hottest inner swirl.
  // `pulse`   subtle breathing scale on the core.
  // `reactT`  transient 0→1→0 bump when `phase==='reacting'` fires.
  const igniteT = useSharedValue(reduceMotion ? 1 : 0);
  const rotT = useSharedValue(0);
  const swirlT = useSharedValue(0);
  const fastT = useSharedValue(0);
  const pulse = useSharedValue(1);
  const reactT = useSharedValue(0);

  // --- Activation sequence -------------------------------------------------
  // Timeline (ms):
  //   0        : WAKE     — orbits accelerate (handled by rotT easing)
  //   0 → 1500 : RELEASE  — orbits expand, backdrop dims (parent)
  //   900 → 2200 : EXPANSION — particles converge toward center
  //   1700 → 3400 : CORE IGNITION — spark → sphere grows
  //   3400+    : ONLINE   — sphere stable, breathing
  // igniteT drives all of this via interpolation inside useDerivedValue.
  useEffect(() => {
    if (reduceMotion) {
      igniteT.value = 1;
      pulse.value = 1;
      return;
    }
    if (phase === 'activation') {
      igniteT.value = 0;
      setActivationFxVisible(true);
      // BIRTH MODE (Jun 2026 polish v3) — the first-reveal activation
      // runs noticeably slower (5000ms vs 4200ms) so the SEED and the
      // CONVERGENT PARTICLES phases are readable BEFORE the sphere
      // forms. Combined with the orbit/halo gating below, this is
      // what makes the user perceive HOME INTELLIGENCE being BORN
      // rather than scaled-up from a smaller formed state.
      const IGNITE_DUR = isFirstReveal ? 5000 : 4200;
      igniteT.value = withTiming(1, { duration: IGNITE_DUR, easing: Easing.out(Easing.cubic) }, (finished) => {
        'worklet';
        if (finished && onActivationComplete) {
          // Call back on JS thread (runOnJS not needed here because
          // Reanimated handles the callback via its scheduler; using
          // explicit import to stay safe across RN versions).
          // We rely on the parent to be idempotent.
        }
      });
      // Signal activation complete slightly before pure easing landing
      // so the UI copy can slide in riding the final beat. First-
      // reveal fires its callback slightly later so the sphere has
      // landed before the parent commits the first narrative beat
      // (parent then adds a dedicated respiro before text appears).
      if (onActivationComplete) {
        const ACT_COMPLETE_AT = isFirstReveal ? 4600 : 3800;
        const FX_HIDE_AT = isFirstReveal ? 5200 : 4400;
        const timer = setTimeout(() => onActivationComplete(), ACT_COMPLETE_AT);
        // Also drop the activation-only FX a bit after completion so
        // the convergent particles don't linger as invisible paint
        // targets forever.
        const fxTimer = setTimeout(() => setActivationFxVisible(false), FX_HIDE_AT);
        return () => { clearTimeout(timer); clearTimeout(fxTimer); };
      }
    }
    return undefined;
  }, [phase, reduceMotion, igniteT, onActivationComplete, pulse, isFirstReveal]);

  // Continuous rotations — forever, slow enough to feel calm.
  useEffect(() => {
    if (reduceMotion) return;
    rotT.value = withRepeat(withTiming(360, { duration: 18000, easing: Easing.linear }), -1, false);
    swirlT.value = withRepeat(withTiming(-360, { duration: 10000, easing: Easing.linear }), -1, false);
    fastT.value = withRepeat(withTiming(360, { duration: 4800, easing: Easing.linear }), -1, false);
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.055, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
        withTiming(1.000, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
      ),
      -1, false,
    );
    return () => {
      cancelAnimation(rotT);
      cancelAnimation(swirlT);
      cancelAnimation(fastT);
      cancelAnimation(pulse);
    };
  }, [reduceMotion, rotT, swirlT, fastT, pulse]);

  // "reacting" bump — one brief glow amplification when real data arrives.
  useEffect(() => {
    if (reduceMotion) return;
    if (phase === 'reacting') {
      reactT.value = withSequence(
        withTiming(1, { duration: 260, easing: Easing.out(Easing.ease) }),
        withDelay(80, withTiming(0, { duration: 520, easing: Easing.inOut(Easing.ease) })),
      );
    }
  }, [phase, reduceMotion, reactT]);

  // --- Palette -------------------------------------------------------------
  const brand = brandColor || '#2CB67D';
  // Hot white core + saturated green mid + green→transparent halo.
  const colorHotCenter = '#FFFFFF';
  const colorBrightGreen = brand;
  const colorDeepGreen = withAlpha(brand, 0.85);
  const colorHaloGreen = withAlpha(brand, 0.55);
  const colorFadeOut = withAlpha(brand, 0);

  // --- Derived values driving Skia props ---------------------------------
  // Smooth phases from igniteT:
  //   wake    : 0.00 → 0.17  (orbit speed-up, slight scale)
  //   release : 0.17 → 0.40  (orbit scale ramp up)
  //   expand  : 0.25 → 0.60  (particles converge)
  //   ignite  : 0.45 → 0.95  (sphere grows from 0 to full)
  //   online  : 0.90 → 1.00  (final settle)
  const easeInOut = (x: number) => {
    'worklet';
    // Smoothstep.
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  const sub = (t: number, a: number, b: number) => {
    'worklet';
    if (t <= a) return 0;
    if (t >= b) return 1;
    return easeInOut((t - a) / (b - a));
  };

  // --- Outer halo bloom (background glow) --------------------------------
  const haloR = useDerivedValue(() => {
    'worklet';
    const base = size * 0.42;
    // During ignite the halo swells, then settles.
    const swell = sub(igniteT.value, 0.45, 0.95);
    const settle = sub(igniteT.value, 0.95, 1.00);
    const r = base * (0.55 + swell * 0.55 - settle * 0.12) * pulse.value;
    const reactBoost = 1 + reactT.value * 0.08;
    return r * reactBoost;
  });
  const haloAlpha = useDerivedValue(() => {
    'worklet';
    // BIRTH MODE — halo stays INVISIBLE until the core has started
    // forming (igniteT > 0.50), then swells to final. Without this
    // gating the halo was already visible at t=0 which gave away the
    // scene before the seed/particles phase.
    if (isFirstReveal) {
      const grow = sub(igniteT.value, 0.52, 0.95);
      return Math.min(0.42, grow * 0.34 + reactT.value * 0.06);
    }
    const grow = sub(igniteT.value, 0.30, 0.95);
    const base = 0.08 + grow * 0.22;
    return Math.min(0.42, base + reactT.value * 0.06);
  });

  // Orbital ring radius (expands slightly during RELEASE/EXPANSION, then
  // settles so the sphere becomes the hero).
  const midRingR = useDerivedValue(() => {
    'worklet';
    const expand = sub(igniteT.value, 0.00, 0.42);
    const settle = sub(igniteT.value, 0.85, 1.00);
    return size * (0.30 + expand * 0.05 - settle * 0.02);
  });

  // Rotation transforms per layer.
  const outerRotTransform = useDerivedValue(() => {
    'worklet';
    // Accelerate rotation during WAKE/RELEASE via a non-linear curve:
    // the base rotT is linear forever, we add a transient "burst" during
    // 0..0.30 of igniteT.
    const burst = (1 - Math.pow(1 - Math.min(1, igniteT.value / 0.30), 2)) * 60;
    return [{ rotate: ((rotT.value + burst) * Math.PI) / 180 }];
  });
  const midRotTransform = useDerivedValue(() => {
    'worklet';
    const burst = (1 - Math.pow(1 - Math.min(1, igniteT.value / 0.35), 2)) * 90;
    return [{ rotate: ((-rotT.value * 1.2 - burst) * Math.PI) / 180 }];
  });
  const innerRotTransform = useDerivedValue(() => {
    'worklet';
    return [{ rotate: ((fastT.value) * Math.PI) / 180 }];
  });

  // Internal nebula (two counter-rotating layers inside the sphere).
  const nebula1Transform = useDerivedValue(() => {
    'worklet';
    return [{ rotate: ((fastT.value * 0.6) * Math.PI) / 180 }];
  });
  const nebula2Transform = useDerivedValue(() => {
    'worklet';
    return [{ rotate: ((-fastT.value * 0.9 + swirlT.value * 0.3) * Math.PI) / 180 }];
  });

  // --- Sphere core (the hero element) ------------------------------------
  // Scale grows from 0 to full during ignition. We render each gradient
  // layer with its own radius so they bloom in sequence.
  const sphereProgress = useDerivedValue(() => {
    'worklet';
    return sub(igniteT.value, 0.42, 0.92);
  });

  const coreOuterR = useDerivedValue(() => {
    'worklet';
    const base = size * 0.19;
    const scale = sphereProgress.value;
    const reactBoost = 1 + reactT.value * 0.06;
    return base * scale * pulse.value * reactBoost;
  });
  const coreMidR = useDerivedValue(() => {
    'worklet';
    const base = size * 0.12;
    const scale = sub(igniteT.value, 0.48, 0.92);
    return base * scale * pulse.value * (1 + reactT.value * 0.04);
  });
  const coreBrightR = useDerivedValue(() => {
    'worklet';
    const base = size * 0.07;
    const scale = sub(igniteT.value, 0.52, 0.88);
    return base * scale * (1 + reactT.value * 0.08);
  });
  const coreHotR = useDerivedValue(() => {
    'worklet';
    const base = size * 0.028;
    const scale = sub(igniteT.value, 0.46, 0.80);
    return base * scale * (1 + reactT.value * 0.12);
  });

  // The "ignition spark" that precedes the sphere — a lone bright pixel
  // that fades OUT as the sphere grows in. Visible only during 0.42..0.58
  // of igniteT in the NORMAL flow. In BIRTH MODE we expand the window
  // backwards so the spark acts as a SEED: it appears VERY early
  // (0.03) at a small radius, grows slowly, stays as particles start
  // to converge, then fades out as the sphere takes over.
  const sparkR = useDerivedValue(() => {
    'worklet';
    const t = igniteT.value;
    if (isFirstReveal) {
      // Seed-first schedule.
      //   0.03 … 0.14  → seed appears and grows subtly
      //   0.14 … 0.42  → seed holds at small size (particles converge)
      //   0.42 … 0.58  → spark bumps brighter as sphere ignites
      //   0.58 … 0.62  → fades out
      if (t < 0.03 || t > 0.62) return 0;
      if (t < 0.42) {
        const grow = sub(t, 0.03, 0.14);
        return size * 0.014 * (0.55 + grow * 0.65);
      }
      const bump = sub(t, 0.42, 0.52);
      const out1 = sub(t, 0.56, 0.62);
      return size * 0.020 * (0.7 + bump * 0.5) * (1 - out1);
    }
    if (t < 0.38 || t > 0.60) return 0;
    const in1 = sub(t, 0.38, 0.46);
    const out1 = sub(t, 0.52, 0.60);
    return size * 0.014 * in1 * (1 - out1 * 0.8);
  });
  const sparkAlpha = useDerivedValue(() => {
    'worklet';
    const t = igniteT.value;
    if (isFirstReveal) {
      if (t < 0.00 || t > 0.62) return 0;
      // Soft fade-in from 0 → 0.03, hold at ~0.9 opacity through the
      // seed/convergence window, fade out as sphere takes over.
      const in1 = sub(t, 0.00, 0.08);
      const out1 = sub(t, 0.54, 0.62);
      return Math.max(0, in1 * (1 - out1));
    }
    if (t < 0.36 || t > 0.62) return 0;
    const in1 = sub(t, 0.36, 0.46);
    const out1 = sub(t, 0.50, 0.62);
    return in1 * (1 - out1);
  });

  // --- Radial "wave" pulses — emanate from the core every few seconds.
  // Two waves in antiphase give the AI field a living, breathing cadence
  // without ever looking busy. Each wave: ring expanding from the core,
  // opacity fading as it travels out. Shown only once the sphere is
  // visible (sphereProgress > ~0.5).
  const wave1T = useSharedValue(0);
  const wave2T = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    wave1T.value = withRepeat(withTiming(1, { duration: 5200, easing: Easing.out(Easing.cubic) }), -1, false);
    wave2T.value = withDelay(2400, withRepeat(withTiming(1, { duration: 5200, easing: Easing.out(Easing.cubic) }), -1, false));
    return () => {
      cancelAnimation(wave1T);
      cancelAnimation(wave2T);
    };
  }, [reduceMotion, wave1T, wave2T]);
  const wave1R = useDerivedValue(() => {
    'worklet';
    const t = wave1T.value;
    const base = size * (0.14 + t * 0.32);
    return base * sub(igniteT.value, 0.55, 0.95);
  });
  const wave1Alpha = useDerivedValue(() => {
    'worklet';
    const t = wave1T.value;
    return (1 - t) * 0.35 * sub(igniteT.value, 0.6, 0.95);
  });
  const wave2R = useDerivedValue(() => {
    'worklet';
    const t = wave2T.value;
    const base = size * (0.12 + t * 0.30);
    return base * sub(igniteT.value, 0.55, 0.95);
  });
  const wave2Alpha = useDerivedValue(() => {
    'worklet';
    const t = wave2T.value;
    return (1 - t) * 0.26 * sub(igniteT.value, 0.6, 0.95);
  });

  // --- Nebula "inside the sphere" opacity --------------------------------
  // The internal swirl only shows up as the sphere is forming/formed.
  const nebulaAlpha = useDerivedValue(() => {
    'worklet';
    const t = igniteT.value;
    const inPhase = sub(t, 0.50, 0.95);
    return 0.0 + inPhase * 0.75;
  });

  // --- Orbital dot opacity & trail opacity -------------------------------
  const orbitAlpha = useDerivedValue(() => {
    'worklet';
    // BIRTH MODE — orbits appear ONLY AFTER the sphere has formed,
    // then settle. In the normal activation they are visible from
    // frame zero (and intensify during activation) because the user
    // tapped a visible orbital graphic. On the first reveal there is
    // no origin orbit to continue, so starting them at zero gives
    // the "forming from a seed" perception the brief requires.
    if (isFirstReveal) {
      const grow = sub(igniteT.value, 0.58, 0.92);
      const settle = sub(igniteT.value, 0.95, 1.00);
      return Math.max(0, grow * 0.90 - settle * 0.12);
    }
    const grow = sub(igniteT.value, 0.00, 0.45);
    const settle = sub(igniteT.value, 0.85, 1.00);
    return 0.45 + grow * 0.5 - settle * 0.15;
  });

  // --- Convergent particles ----------------------------------------------
  // Six particles start on the mid ring and converge toward center during
  // EXPANSION/IGNITION, then fade. Each has a different starting angle.
  const particles = useMemo(() => {
    const list: { angle: number; delay: number }[] = [];
    for (let i = 0; i < 7; i++) {
      list.push({ angle: (i * 51.4) % 360, delay: (i % 3) * 0.04 });
    }
    return list;
  }, []);

  // --- Orbital dust — persistent AI field around the sphere ------------
  // 10 tiny dots living on pseudo-random orbits at varied radii, each
  // moving at its own angular velocity. These make the scene look ALIVE
  // during THINKING without being busy: particles are small, dim, and
  // appear only once the sphere exists (sphereProgress > ~0.4).
  // All animation is driven by three shared time values (slow/med/fast)
  // multiplied by the dot's per-slot speed factor.
  const dustSlots = useMemo(() => {
    // Hand-picked angles+radii so no two dots sit on the same visual
    // line, breaking any radar-like symmetry.
    // Perf: trimmed from 10 to 6 — the field reads just as alive with
    // 6 well-distributed dots and halves the useDerivedValue count.
    return [
      { angleDeg:  12, rNorm: 0.33, speedK:  1.0, phase: 0.0, blink: 0.0 },
      { angleDeg: 142, rNorm: 0.29, speedK:  1.4, phase: 0.1, blink: 0.2 },
      { angleDeg: 255, rNorm: 0.26, speedK:  0.7, phase: 0.2, blink: 0.4 },
      { angleDeg:  40, rNorm: 0.47, speedK:  0.5, phase: 0.7, blink: 0.9 },
      { angleDeg: 220, rNorm: 0.32, speedK: -0.9, phase: 0.4, blink: 0.5 },
      { angleDeg: 335, rNorm: 0.28, speedK: -0.6, phase: 0.9, blink: 0.7 },
    ];
  }, []);

  // We can't easily animate position inside a `.map(...).map(SkiaValue)`
  // without creating many hooks — Rules of Hooks forbid that. Instead,
  // we animate ONE shared "progress" value and compute particle positions
  // in each useDerivedValue below (one per particle, but a fixed number
  // created at mount, which is legal).
  const particleProgress = useDerivedValue(() => {
    'worklet';
    const t = igniteT.value;
    // BIRTH MODE — delay the convergence so the SEED beat is clearly
    // readable BEFORE particles start traveling toward the center.
    // Normal flow keeps the original 0.22..0.58 window.
    if (isFirstReveal) {
      return sub(t, 0.18, 0.52);
    }
    return sub(t, 0.22, 0.58);
  });
  const particleAlpha = useDerivedValue(() => {
    'worklet';
    const p = particleProgress.value;
    // Fade in while traveling, fade out as they merge into the sphere.
    return (p < 0.5 ? p * 2 : 1 - (p - 0.5) * 2) * 0.9;
  });

  // --- Drawing -----------------------------------------------------------
  // Partial arcs (NOT full circles) to break the "radar" feel. We build
  // them as SVG path strings so they work BEFORE Skia's wasm backend
  // has finished loading on web (otherwise Skia.Path.Make() would
  // crash at module eval time on the first render).
  const innerArcPathStr = useMemo(() => {
    const r = size * 0.22;
    const polar = (deg: number) => {
      const rad = (deg - 90) * (Math.PI / 180);
      return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
    };
    const arc = (startDeg: number, sweep: number) => {
      const start = polar(startDeg);
      const end = polar(startDeg + sweep);
      const large = sweep > 180 ? 1 : 0;
      return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 1 ${end.x} ${end.y}`;
    };
    return `${arc(-40, 120)} ${arc(150, 90)}`;
  }, [cx, cy, size]);

  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Canvas style={{ flex: 1 }}>
        {/* ------- Outer soft halo bloom (fills behind everything) ------- */}
        <Group>
          <Circle cx={cx} cy={cy} r={haloR} opacity={haloAlpha}>
            <RadialGradient
              c={vec(cx, cy)}
              r={size * 0.46}
              colors={[colorHaloGreen, colorFadeOut]}
            />
            {/* Perf: blur reduced 26→18. Visually indistinguishable at
                NUCLEUS_FINAL_SIZE=280 but saves measurable GPU time. */}
            <BlurMask blur={18} style="normal" />
          </Circle>
        </Group>

        {/* ------- Mid-dashed orbital ring (CCW) ------- */}
        <Group origin={vec(cx, cy)} transform={midRotTransform} opacity={orbitAlpha}>
          <Circle
            cx={cx}
            cy={cy}
            r={midRingR}
            style="stroke"
            strokeWidth={1}
            color={withAlpha(brand, 0.42)}
          />
          {/* Two small orbiting dots on the mid ring */}
          <Circle cx={cx + size * 0.30} cy={cy} r={2.4} color={colorBrightGreen}>
            <BlurMask blur={1.4} style="solid" />
          </Circle>
          <Circle cx={cx - size * 0.30} cy={cy - size * 0.02} r={1.8} color={withAlpha(brand, 0.72)} />
        </Group>

        {/* ------- Outer dashed orbital ring (CW) + 3 nodes ------- */}
        <Group origin={vec(cx, cy)} transform={outerRotTransform} opacity={orbitAlpha}>
          <Circle
            cx={cx}
            cy={cy}
            r={size * 0.42}
            style="stroke"
            strokeWidth={1}
            color={withAlpha(brand, 0.32)}
          />
          <Circle cx={cx + size * 0.42} cy={cy} r={3.2} color={colorBrightGreen}>
            <BlurMask blur={1.6} style="solid" />
          </Circle>
          <Circle cx={cx - size * 0.26} cy={cy + size * 0.33} r={2.2} color={withAlpha(brand, 0.85)} />
          <Circle cx={cx + size * 0.08} cy={cy - size * 0.41} r={1.6} color={withAlpha(brand, 0.65)} />
        </Group>

        {/* ------- Inner partial arcs (fast CW), break symmetry ------- */}
        <Group origin={vec(cx, cy)} transform={innerRotTransform} opacity={orbitAlpha}>
          <Path
            path={innerArcPathStr}
            style="stroke"
            strokeWidth={1.4}
            color={withAlpha(brand, 0.55)}
            strokeCap="round"
          />
        </Group>

        {/* ------- Radial waves emanating from the core ------- */}
        <Circle cx={cx} cy={cy} r={wave1R} style="stroke" strokeWidth={1.2} color={colorBrightGreen} opacity={wave1Alpha}>
          <BlurMask blur={2.5} style="normal" />
        </Circle>
        <Circle cx={cx} cy={cy} r={wave2R} style="stroke" strokeWidth={1} color={withAlpha(brand, 0.9)} opacity={wave2Alpha}>
          <BlurMask blur={2} style="normal" />
        </Circle>

        {/* ------- Orbital dust — persistent AI field around the sphere ------- */}
        {dustSlots.map((d, i) => (
          <OrbitalDust
            key={`dust-${i}`}
            cx={cx}
            cy={cy}
            size={size}
            slot={d}
            rotT={rotT}
            fastT={fastT}
            igniteT={igniteT}
            color={brand}
            visibilityStart={isFirstReveal ? 0.70 : 0.45}
            visibilityRange={isFirstReveal ? 0.25 : 0.30}
          />
        ))}

        {/* ------- Convergent particles (fed into the core) -------
            Rendered ONLY while activationFxVisible === true. After the
            ignition sequence completes they stop being painted at all,
            saving GPU during the long thinking state. */}
        {activationFxVisible && particles.map((pt, i) => (
          <ConvergingParticle
            key={i}
            cx={cx}
            cy={cy}
            startRadius={size * 0.33}
            angleDeg={pt.angle}
            delay={pt.delay}
            progress={particleProgress}
            alpha={particleAlpha}
            color={colorBrightGreen}
          />
        ))}

        {/* ------- Ignition spark (precedes the sphere) ------- */}
        {activationFxVisible && (
          <Circle cx={cx} cy={cy} r={sparkR} opacity={sparkAlpha} color={colorHotCenter}>
            <BlurMask blur={5} style="solid" />
          </Circle>
        )}

        {/* ------- Core sphere — hero ------- */}
        {/* Layer 1 : outer soft bloom halo of the sphere itself (big blur) */}
        <Circle cx={cx} cy={cy} r={coreOuterR}>
          <RadialGradient
            c={vec(cx, cy)}
            r={size * 0.22}
            colors={[colorBrightGreen, colorFadeOut]}
          />
          <BlurMask blur={14} style="normal" />
        </Circle>

        {/* Layer 2 : mid-body of the sphere (saturated green) */}
        <Circle cx={cx} cy={cy} r={coreMidR}>
          <RadialGradient
            c={vec(cx, cy)}
            r={size * 0.14}
            colors={[colorBrightGreen, colorDeepGreen, withAlpha(brand, 0.15)]}
            positions={[0, 0.55, 1]}
          />
          <BlurMask blur={5} style="normal" />
        </Circle>

        {/* ------- Nebula interior (inside the sphere) ------- */}
        {/* Masked to the sphere mid-body so the swirl stays "inside". */}
        <Mask
          mode="alpha"
          mask={
            <Circle cx={cx} cy={cy} r={coreMidR} color="white" />
          }
        >
          {/* Nebula layer A : brighter diagonal patch rotating slow */}
          <Group origin={vec(cx, cy)} transform={nebula1Transform} opacity={nebulaAlpha}>
            <Circle
              cx={cx - size * 0.035}
              cy={cy - size * 0.012}
              r={size * 0.055}
              color={colorHotCenter}
              opacity={0.42}
            >
              <BlurMask blur={10} style="normal" />
            </Circle>
            <Circle
              cx={cx + size * 0.028}
              cy={cy + size * 0.030}
              r={size * 0.038}
              color={colorBrightGreen}
              opacity={0.65}
            >
              <BlurMask blur={8} style="normal" />
            </Circle>
          </Group>

          {/* Nebula layer B : counter-rotating darker swirl */}
          <Group origin={vec(cx, cy)} transform={nebula2Transform} opacity={nebulaAlpha}>
            <Circle
              cx={cx + size * 0.040}
              cy={cy - size * 0.018}
              r={size * 0.030}
              color={colorHotCenter}
              opacity={0.35}
            >
              <BlurMask blur={6} style="normal" />
            </Circle>
            <Circle
              cx={cx - size * 0.020}
              cy={cy + size * 0.040}
              r={size * 0.022}
              color={withAlpha(brand, 0.9)}
              opacity={0.55}
            >
              <BlurMask blur={5} style="normal" />
            </Circle>
          </Group>
        </Mask>

        {/* Layer 3 : bright inner body (whiter) */}
        <Circle cx={cx} cy={cy} r={coreBrightR}>
          <RadialGradient
            c={vec(cx, cy)}
            r={size * 0.08}
            colors={[colorHotCenter, colorBrightGreen, withAlpha(brand, 0.0)]}
            positions={[0, 0.55, 1]}
          />
          <BlurMask blur={2.4} style="normal" />
        </Circle>

        {/* Layer 4 : hot white center (highest intensity) */}
        <Circle cx={cx} cy={cy} r={coreHotR} color={colorHotCenter}>
          <BlurMask blur={2.2} style="solid" />
        </Circle>
      </Canvas>
    </View>
  );
}

/**
 * ConvergingParticle — a single particle traveling from an outer radius
 * toward the center along a straight path during activation. Position
 * driven on the UI thread by Reanimated-shared `progress` (0..1) and
 * `alpha` (0..1) values. Angle offset is a static prop.
 */
function ConvergingParticle({
  cx,
  cy,
  startRadius,
  angleDeg,
  delay,
  progress,
  alpha,
  color,
}: {
  cx: number;
  cy: number;
  startRadius: number;
  angleDeg: number;
  delay: number;
  progress: { value: number };
  alpha: { value: number };
  color: string;
}) {
  const rad = (angleDeg * Math.PI) / 180;
  const px = useDerivedValue(() => {
    'worklet';
    const p = Math.max(0, Math.min(1, progress.value - delay));
    const r = startRadius * (1 - p);
    return cx + r * Math.cos(rad);
  });
  const py = useDerivedValue(() => {
    'worklet';
    const p = Math.max(0, Math.min(1, progress.value - delay));
    const r = startRadius * (1 - p);
    return cy + r * Math.sin(rad);
  });
  const particleAlpha = useDerivedValue(() => {
    'worklet';
    const p = Math.max(0, Math.min(1, progress.value - delay));
    // Fade in fast, fade out as it reaches the center.
    const fadeIn = p < 0.2 ? p / 0.2 : 1;
    const fadeOut = p > 0.75 ? 1 - (p - 0.75) / 0.25 : 1;
    return fadeIn * fadeOut * alpha.value;
  });
  const r = useDerivedValue(() => {
    'worklet';
    const p = Math.max(0, Math.min(1, progress.value - delay));
    // Particles get slightly brighter/thicker as they approach the center.
    return 1.4 + p * 1.8;
  });
  return (
    <Circle cx={px} cy={py} r={r} opacity={particleAlpha} color={color}>
      <BlurMask blur={1.4} style="solid" />
    </Circle>
  );
}

/**
 * OrbitalDust — a single tiny dot living on a pseudo-orbit around the
 * nucleus. Movement is driven by shared time values on the UI thread.
 * The dot has its own radial offset, angular speed and blink cycle so
 * no two dots look alike. Visible only once the sphere exists.
 */
function OrbitalDust({
  cx, cy, size, slot, rotT, fastT, igniteT, color,
  visibilityStart = 0.45, visibilityRange = 0.30,
}: {
  cx: number;
  cy: number;
  size: number;
  slot: { angleDeg: number; rNorm: number; speedK: number; phase: number; blink: number };
  rotT: { value: number };
  fastT: { value: number };
  igniteT: { value: number };
  color: string;
  visibilityStart?: number;
  visibilityRange?: number;
}) {
  const baseR = size * slot.rNorm;
  const px = useDerivedValue(() => {
    'worklet';
    const deg = slot.angleDeg + rotT.value * slot.speedK;
    const rad = (deg * Math.PI) / 180;
    return cx + baseR * Math.cos(rad);
  });
  const py = useDerivedValue(() => {
    'worklet';
    const deg = slot.angleDeg + rotT.value * slot.speedK;
    const rad = (deg * Math.PI) / 180;
    return cy + baseR * Math.sin(rad);
  });
  const alpha = useDerivedValue(() => {
    'worklet';
    // Only visible once the sphere has formed. The window is configurable
    // (longer / later for the first-reveal birth sequence).
    const visible = Math.max(0, Math.min(1, (igniteT.value - visibilityStart) / visibilityRange));
    // Each dot has a sinusoidal blink driven by fastT with a phase
    // offset per slot. Blink amplitude is modulated by slot.blink.
    const t = (fastT.value / 360) + slot.phase;
    const blink = 0.55 + 0.45 * Math.sin(t * Math.PI * 2);
    const amp = 0.5 + 0.5 * slot.blink;
    return visible * (0.35 + 0.5 * blink * amp);
  });
  const r = useDerivedValue(() => {
    'worklet';
    // Tiny: 0.6–1.8 px. Depth illusion via radius variation.
    const t = (fastT.value / 360) + slot.phase;
    return 0.9 + 0.6 * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 + 1.3));
  });
  return (
    <Circle cx={px} cy={py} r={r} opacity={alpha} color={color}>
      <BlurMask blur={1.0} style="solid" />
    </Circle>
  );
}
