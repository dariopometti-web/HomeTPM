/**
 * microanimations.ts — HomeTPM Motion Language (Jun 2026).
 *
 * A tiny set of REUSABLE microanimation primitives for the standard HomeTPM
 * UI. These are intentionally short, functional and discreet — the exact
 * OPPOSITE of the cinematic, organic motion inside Home Intelligence. The
 * contrast is deliberate: Home Intelligence should feel like a different,
 * intelligent layer.
 *
 * Rules:
 *   • Every primitive respects system Reduce Motion. When enabled, the
 *     animation collapses to an instant value swap — no delays, no jank,
 *     no visual "flash".
 *   • Every primitive uses `useNativeDriver` where possible (opacity /
 *     transform). We do NOT animate `height`, `width`, `top`, etc.
 *   • No shared timers. Each hook owns its own `Animated.Value`.
 *   • Primitives are OPT-IN. Do not scatter them across the app — apply
 *     only where the brief explicitly asks for them.
 *
 * Available primitives:
 *   • useFadeSlideIn(options?)   — card appear
 *   • useSpringScale(trigger)    — micro-spring on add
 *   • useProgressTo(target)      — linear progress fill
 *   • useCountUp(value, options?)— numeric count-up for important values
 *
 * Each primitive returns the raw `Animated` style/value and the current
 * tween status so screens can compose freely.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

// Cache the Reduce Motion result process-wide. The native call is cheap
// but we do not want each hook to re-query it on every mount.
let reduceMotionCache: boolean | null = null;

function readReduceMotion(): Promise<boolean> {
  if (reduceMotionCache !== null) return Promise.resolve(reduceMotionCache);
  return AccessibilityInfo.isReduceMotionEnabled().then((v) => {
    reduceMotionCache = v;
    return v;
  });
}

// ─── useFadeSlideIn ───────────────────────────────────────────────────────
/**
 * Fade + light vertical translation reveal.
 *   • Default: 10px slide, 260ms duration, delay 0.
 *   • Use for: freshly created cards, newly inserted rows.
 *   • Do NOT use for: content that already exists in the scroll surface.
 *
 * Returns an Animated style you can spread into the top-level View.
 */
export function useFadeSlideIn(opts?: { distance?: number; duration?: number; delay?: number }) {
  const distance = opts?.distance ?? 10;
  const duration = opts?.duration ?? 260;
  const delay = opts?.delay ?? 0;
  const t = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let cancelled = false;
    readReduceMotion().then((rm) => {
      if (cancelled) return;
      if (rm) {
        t.setValue(1);
        return;
      }
      Animated.timing(t, {
        toValue: 1,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
    return () => { cancelled = true; };
  }, [t, distance, duration, delay]);

  return {
    style: {
      opacity: t,
      transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
    },
  };
}

// ─── useSpringScale ───────────────────────────────────────────────────────
/**
 * Short tactile spring on `trigger` identity change. Non-decorative —
 * use ONLY when the user did an "add" action and you want a kinetic
 * acknowledgement.
 *
 * Returns a style with `transform: [{ scale }]`.
 */
export function useSpringScale(trigger: unknown, opts?: { peak?: number }) {
  const peak = opts?.peak ?? 1.06;
  const scale = useRef(new Animated.Value(1)).current;
  const firstRef = useRef(true);

  useEffect(() => {
    if (firstRef.current) { firstRef.current = false; return; }
    let cancelled = false;
    readReduceMotion().then((rm) => {
      if (cancelled || rm) return;
      Animated.sequence([
        Animated.spring(scale, { toValue: peak, friction: 6, tension: 220, useNativeDriver: true }),
        Animated.spring(scale, { toValue: 1, friction: 6, tension: 180, useNativeDriver: true }),
      ]).start();
    });
    return () => { cancelled = true; };
  }, [trigger, scale, peak]);

  return { style: { transform: [{ scale }] } };
}

// ─── useProgressTo ────────────────────────────────────────────────────────
/**
 * Smoothly animate from current value to `target` (both 0..1).
 *   • Use for: progress bars, radial fills, segment reveals.
 *   • Reduce Motion → snap to target instantly.
 *
 * Returns the raw `Animated.Value` so you can interpolate it as width/
 * strokeDashoffset/opacity in your renderer. NOTE: progress fills
 * typically animate `width`/`strokeDashoffset`, which cannot use the
 * native driver — be aware when styling.
 */
export function useProgressTo(target: number, opts?: { duration?: number }) {
  const duration = opts?.duration ?? 480;
  const value = useRef(new Animated.Value(target)).current;
  const firstRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    readReduceMotion().then((rm) => {
      if (cancelled) return;
      if (rm || firstRef.current) {
        firstRef.current = false;
        value.setValue(target);
        return;
      }
      Animated.timing(value, {
        toValue: target,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    });
    return () => { cancelled = true; };
  }, [target, duration, value]);

  return value;
}

// ─── useCountUp ───────────────────────────────────────────────────────────
/**
 * Count the displayed integer up (or down) toward `value`. Snaps when
 * Reduce Motion is enabled or when the delta is "too large" (> 50 by
 * default) so we never roll through hundreds of frames.
 *
 * Returns the integer to render; recompute string formatting at the
 * callsite (e.g. with locale-aware thousands separators).
 */
export function useCountUp(
  value: number,
  opts?: { duration?: number; snapOverDelta?: number },
) {
  const duration = opts?.duration ?? 600;
  const snapOverDelta = opts?.snapOverDelta ?? 50;
  const a = useRef(new Animated.Value(value)).current;
  const [display, setDisplay] = useState<number>(value);
  const prevRef = useRef<number>(value);
  const firstRef = useRef(true);

  useEffect(() => {
    if (firstRef.current) {
      firstRef.current = false;
      prevRef.current = value;
      setDisplay(value);
      return;
    }
    if (prevRef.current === value) return;
    const from = prevRef.current;
    prevRef.current = value;

    let cancelled = false;
    readReduceMotion().then((rm) => {
      if (cancelled) return;
      const delta = Math.abs(value - from);
      if (rm || delta > snapOverDelta) {
        setDisplay(value);
        return;
      }
      a.setValue(from);
      Animated.timing(a, {
        toValue: value,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    });
    return () => { cancelled = true; };
  }, [value, duration, snapOverDelta, a]);

  useEffect(() => {
    const sub = a.addListener(({ value: v }) => setDisplay(Math.round(v)));
    return () => a.removeListener(sub);
  }, [a]);

  return display;
}
