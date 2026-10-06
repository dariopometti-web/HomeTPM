/**
 * HomeIntelligenceWebNucleus — web preview stand-in for
 * `HomeIntelligenceSkiaNucleus`.
 *
 * `@shopify/react-native-skia` relies on CanvasKit (WebAssembly) which
 * requires an explicit async init in the browser. Since the real
 * HomeTPM experience is validated ON-DEVICE (iOS native build), this
 * component exists only so Metro's web preview keeps rendering the
 * `/intelligence` overlay — it is NOT the production nucleus.
 *
 * It uses pure `react-native-svg` + `react-native-reanimated` to show
 * a simplified version of the ignition sequence (orbital rings + a
 * growing green core). The animation shape mirrors the Skia one so a
 * developer looking at the preview still gets an idea of the timing.
 *
 * This component is NEVER imported on native: the parent component
 * does a `Platform.OS === 'web'` check and only delegates to this
 * on web.
 */
import React, { useEffect } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { NucleusPhase } from './HomeIntelligenceSkiaNucleus';

const AnimatedG = Animated.createAnimatedComponent(G);

type Props = {
  size: number;
  phase: NucleusPhase;
  reduceMotion: boolean;
  brandColor: string;
  isFirstReveal?: boolean;
  onActivationComplete?: () => void;
};

export default function HomeIntelligenceWebNucleus({
  size,
  phase,
  reduceMotion,
  brandColor,
  isFirstReveal = false,
  onActivationComplete,
}: Props) {
  const cx = size / 2;
  const cy = size / 2;

  const ignite = useSharedValue(reduceMotion ? 1 : 0);
  const rot = useSharedValue(0);
  const rotFast = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      ignite.value = 1;
      return;
    }
    if (phase === 'activation') {
      ignite.value = 0;
      const DUR = isFirstReveal ? 4600 : 3600;
      const CB_AT = isFirstReveal ? 4200 : 3200;
      ignite.value = withTiming(1, { duration: DUR, easing: Easing.out(Easing.cubic) });
      const timer = setTimeout(() => { onActivationComplete?.(); }, CB_AT);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [phase, reduceMotion, ignite, onActivationComplete, isFirstReveal]);

  useEffect(() => {
    if (reduceMotion) return;
    rot.value = withRepeat(withTiming(360, { duration: 18000, easing: Easing.linear }), -1, false);
    rotFast.value = withRepeat(withTiming(360, { duration: 4800, easing: Easing.linear }), -1, false);
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.05, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
        withTiming(1.00, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
      ),
      -1, false,
    );
    return () => {
      cancelAnimation(rot);
      cancelAnimation(rotFast);
      cancelAnimation(pulse);
    };
  }, [reduceMotion, rot, rotFast, pulse]);

  // Rotation transforms (via animated props so SVG groups rotate on
  // the native driver when available).
  const outerRotProps = useAnimatedProps(() => ({
    transform: `rotate(${rot.value} ${cx} ${cy})`,
  }) as any);
  const innerRotProps = useAnimatedProps(() => ({
    transform: `rotate(${rotFast.value} ${cx} ${cy})`,
  }) as any);

  // Core: scales up from 0 as ignition progresses. In birth mode we
  // delay the appearance so the user sees the halo/orbits form
  // AFTER a seed-only beat.
  const coreStyle = useAnimatedStyle(() => {
    const window = isFirstReveal ? 0.42 : 0.42;
    const start = isFirstReveal ? 0.44 : 0.42;
    const p = Math.max(0, Math.min(1, (ignite.value - start) / window));
    return {
      opacity: p,
      transform: [{ scale: p * pulse.value }],
    };
  });
  const haloStyle = useAnimatedStyle(() => {
    // BIRTH MODE — halo invisible until the sphere has formed.
    if (isFirstReveal) {
      const p = Math.max(0, Math.min(1, (ignite.value - 0.52) / 0.4));
      return {
        opacity: p * 0.30,
        transform: [{ scale: 0.6 + p * 0.5 }],
      };
    }
    const p = Math.max(0, Math.min(1, (ignite.value - 0.3) / 0.6));
    return {
      opacity: 0.08 + p * 0.22,
      transform: [{ scale: 0.6 + p * 0.5 }],
    };
  });
  // BIRTH MODE — orbit rings fade in only after the sphere has formed.
  // In the normal flow they are visible from the start (opacity 1).
  const orbitStyle = useAnimatedStyle(() => {
    if (!isFirstReveal) return { opacity: 1 };
    const p = Math.max(0, Math.min(1, (ignite.value - 0.56) / 0.34));
    return { opacity: p };
  });

  const soft = brandColor + '55';
  const subtle = brandColor + '2A';

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            width: size * 0.92, height: size * 0.92,
            borderRadius: size * 0.46, backgroundColor: brandColor,
          },
          haloStyle,
        ]}
      />
      <Animated.View style={[{ width: size, height: size, position: 'absolute' }, orbitStyle]} pointerEvents="none">
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <AnimatedG animatedProps={outerRotProps}>
            <Circle cx={cx} cy={cy} r={size * 0.42} stroke={soft} strokeWidth={1} fill="none" strokeDasharray="4 10" />
            <Circle cx={cx + size * 0.42} cy={cy} r={3.2} fill={brandColor} />
            <Circle cx={cx - size * 0.26} cy={cy + size * 0.33} r={2.2} fill={brandColor} />
          </AnimatedG>
          <AnimatedG animatedProps={innerRotProps}>
            <Circle cx={cx} cy={cy} r={size * 0.22} stroke={subtle} strokeWidth={1} fill="none" />
            <Path
              d={`M ${cx + size * 0.22} ${cy} A ${size * 0.22} ${size * 0.22} 0 0 1 ${cx} ${cy + size * 0.22}`}
              stroke={brandColor}
              strokeWidth={1.4}
              fill="none"
              strokeLinecap="round"
            />
          </AnimatedG>
        </Svg>
      </Animated.View>
      <Animated.View
        style={[
          {
            position: 'absolute',
            width: size * 0.22, height: size * 0.22,
            borderRadius: size * 0.11,
            backgroundColor: brandColor,
            shadowColor: brandColor,
            shadowOpacity: 0.9, shadowRadius: 16, shadowOffset: { width: 0, height: 0 },
          },
          coreStyle,
        ]}
      />
    </View>
  );
}
