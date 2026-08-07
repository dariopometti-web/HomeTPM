import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';

// Cross-fading slideshow used as a soft ambient hero banner on the Home screen.
// Images cycle every `intervalMs` (default 7s) with a 1200ms cross-fade so the
// motion is gentle and never distracts from the content that sits on top.
export type HeroSlideshowProps = {
  images: string[];
  height?: number;
  intervalMs?: number;
  fadeMs?: number;
  // Color(s) used for the bottom fade so the hero blends seamlessly into the
  // surface color of the page below. Pass the exact surface color from the
  // active theme (light or dark) so the transition is invisible.
  fadeToColor?: string;
  // Extra dimming layer opacity on top of the images (0..1). Useful when the
  // theme is dark and images are bright. Defaults to 0 (no dim).
  dimOpacity?: number;
  // Optional array of preferred widths appended as query params to CDN URLs
  // (Pexels / Unsplash). Not required — passthrough if URLs already have params.
};

// Attach reasonable size params to Pexels / Unsplash URLs to reduce bandwidth.
function optimize(url: string): string {
  if (!url) return url;
  if (url.includes('?')) return url;
  if (url.includes('images.pexels.com')) {
    return `${url}?auto=compress&cs=tinysrgb&w=1400`;
  }
  if (url.includes('images.unsplash.com')) {
    return `${url}?w=1400&q=80&auto=format&fit=crop`;
  }
  return url;
}

export default function HeroSlideshow({
  images,
  height = 380,
  intervalMs = 7000,
  fadeMs = 1200,
  fadeToColor,
  dimOpacity = 0,
}: HeroSlideshowProps) {
  const optimized = images.map(optimize);
  const [index, setIndex] = useState(0);
  const [nextIndex, setNextIndex] = useState(1 % Math.max(1, optimized.length));
  const opacity = useSharedValue(0); // opacity of the top "next" layer

  // Advance current -> next once the cross-fade completes. Runs on the JS
  // thread so React state stays consistent.
  const advance = useCallback(() => {
    setIndex((prev) => {
      const total = optimized.length;
      if (total === 0) return prev;
      const nextI = (prev + 1) % total;
      setNextIndex((nextI + 1) % total);
      return nextI;
    });
    opacity.value = 0;
  }, [optimized.length, opacity]);

  useEffect(() => {
    if (optimized.length <= 1) return;
    const id = setInterval(() => {
      opacity.value = withTiming(
        1,
        { duration: fadeMs, easing: Easing.inOut(Easing.ease) },
        (finished) => {
          if (finished) {
            runOnJS(advance)();
          }
        },
      );
    }, intervalMs);
    return () => clearInterval(id);
  }, [optimized.length, intervalMs, fadeMs, opacity, advance]);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (optimized.length === 0) return null;

  const { rgba1, rgba0 } = toRgbaPair(fadeToColor || '#FAF7F2');
  const bottomColor = rgba1;
  const midColor = rgba0;

  return (
    <View style={[styles.wrap, { height }]} pointerEvents="none">
      <Image
        source={{ uri: optimized[index] }}
        style={StyleSheet.absoluteFill as any}
        contentFit="cover"
        transition={0}
        cachePolicy="memory-disk"
      />
      {optimized.length > 1 && (
        <Animated.View style={[StyleSheet.absoluteFill as any, overlayStyle]}>
          <Image
            source={{ uri: optimized[nextIndex] }}
            style={StyleSheet.absoluteFill as any}
            contentFit="cover"
            transition={0}
            cachePolicy="memory-disk"
          />
        </Animated.View>
      )}
      {/* Optional dim layer for legibility on very bright images */}
      {dimOpacity > 0 && (
        <View
          style={[
            StyleSheet.absoluteFill as any,
            { backgroundColor: `rgba(0,0,0,${dimOpacity})` },
          ]}
        />
      )}
      {/* Two-layer gradient for readability:
          (1) A dark scrim at the top gives the white headline enough
              contrast against any background photo (previously washed out
              on light-coloured images — reported by the user).
          (2) A vertical fade at the bottom melts the image smoothly into
              the page surface color so the transition is invisible. */}
      <LinearGradient
        colors={[
          'rgba(0,0,0,0.55)',   // top: dark scrim — 55% black
          'rgba(0,0,0,0.18)',   // headline area still slightly darkened
          'rgba(0,0,0,0)',      // clear zone for the visual
          midColor,             // page-color veil starts
          bottomColor,          // fully page-color at the bottom
        ]}
        locations={[0, 0.20, 0.48, 0.85, 1]}
        style={StyleSheet.absoluteFill as any}
      />
      {/* Optional bottom-to-top subtle darkening under the headline area,
          ensures readability even when the image has a bright ceiling. */}
      <LinearGradient
        colors={['rgba(0,0,0,0.35)', 'rgba(0,0,0,0)']}
        locations={[0, 0.35]}
        style={[StyleSheet.absoluteFill as any, { height: '45%' }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', overflow: 'hidden' },
});

// Convert a hex (#RRGGBB) or existing rgba() string into a fully opaque and
// fully transparent pair used for the vertical gradient at the bottom of the
// hero. This guarantees the transition into the page surface is invisible.
function toRgbaPair(input: string): { rgba1: string; rgba0: string } {
  const hexMatch = /^#([0-9a-fA-F]{6})$/.exec(input);
  if (hexMatch) {
    const int = parseInt(hexMatch[1], 16);
    const r = (int >> 16) & 255;
    const g = (int >> 8) & 255;
    const b = int & 255;
    return { rgba1: `rgba(${r},${g},${b},1)`, rgba0: `rgba(${r},${g},${b},0)` };
  }
  const rgbaMatch = /rgba?\(([^)]+)\)/.exec(input);
  if (rgbaMatch) {
    const parts = rgbaMatch[1].split(',').map((s) => s.trim());
    const [r, g, b] = parts;
    return { rgba1: `rgba(${r},${g},${b},1)`, rgba0: `rgba(${r},${g},${b},0)` };
  }
  return { rgba1: 'rgba(250,247,242,1)', rgba0: 'rgba(250,247,242,0)' };
}
