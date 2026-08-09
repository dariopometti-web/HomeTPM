import React from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect, Circle, Line, G, Defs, LinearGradient, Stop } from 'react-native-svg';

// -----------------------------------------------------------------------
// ProfileIllustration — 4 SVG scenes for the "House Style" onboarding step.
//
// Each illustration is a minimal isometric-inspired scene rendered in a
// single accent colour so it swaps with the brand palette without extra
// asset work. Kept intentionally simple (few strokes, no text) so it feels
// premium and doesn't compete with the copy.
// -----------------------------------------------------------------------

type Variant = 'minimalist' | 'relaxed' | 'balanced' | 'impeccable';

type Props = {
  variant: Variant;
  size?: number;
  color: string;
  bg?: string;
};

export default function ProfileIllustration({ variant, size = 72, color, bg }: Props) {
  const scenes: Record<Variant, React.ReactNode> = {
    // Minimalist — a single tall vase on a low table. Very airy.
    minimalist: (
      <>
        <Line x1="14" y1="70" x2="86" y2="70" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.5} />
        <Rect x="42" y="60" width="16" height="10" rx="2" fill="none" stroke={color} strokeWidth={2} />
        <Path d="M 48 60 C 46 46 52 40 50 30 C 48 20 52 18 52 12" stroke={color} strokeWidth={2} fill="none" strokeLinecap="round" />
        <Circle cx="52" cy="12" r="3" fill={color} />
      </>
    ),
    // Relaxed — a sofa outline with a plant. Warm & lived-in.
    relaxed: (
      <>
        <Rect x="20" y="46" width="52" height="20" rx="6" fill="none" stroke={color} strokeWidth={2} />
        <Rect x="22" y="40" width="22" height="10" rx="3" fill="none" stroke={color} strokeWidth={2} />
        <Rect x="48" y="40" width="22" height="10" rx="3" fill="none" stroke={color} strokeWidth={2} />
        <Line x1="14" y1="70" x2="86" y2="70" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.5} />
        <Path d="M 78 66 C 74 60 76 54 80 52 C 82 50 84 54 82 58 C 80 62 82 64 78 66 Z" fill={color} opacity={0.55} />
        <Line x1="80" y1="52" x2="80" y2="66" stroke={color} strokeWidth={1.4} />
      </>
    ),
    // Balanced — 3 stacked cards, evoking a curated shelf. Symmetrical.
    balanced: (
      <>
        <Line x1="14" y1="72" x2="86" y2="72" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.5} />
        <Rect x="18" y="26" width="64" height="6" rx="1" fill="none" stroke={color} strokeWidth={1.6} />
        <Rect x="18" y="40" width="64" height="6" rx="1" fill="none" stroke={color} strokeWidth={1.6} />
        <Rect x="18" y="54" width="64" height="6" rx="1" fill="none" stroke={color} strokeWidth={1.6} />
        <Circle cx="34" cy="29" r="2" fill={color} />
        <Circle cx="50" cy="43" r="2" fill={color} />
        <Circle cx="66" cy="57" r="2" fill={color} />
      </>
    ),
    // Impeccable — a diamond-shaped emblem in a delicate frame. Formal.
    impeccable: (
      <>
        <Defs>
          <LinearGradient id="imp-grad" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity="0.9" />
            <Stop offset="1" stopColor={color} stopOpacity="0.35" />
          </LinearGradient>
        </Defs>
        <Line x1="14" y1="70" x2="86" y2="70" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.5} />
        <Path d="M 50 20 L 74 42 L 50 66 L 26 42 Z" fill="url(#imp-grad)" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        <Path d="M 38 42 L 50 30 L 62 42" stroke={color} strokeWidth={1.4} fill="none" opacity={0.7} />
        <Path d="M 42 42 L 50 56 L 58 42" stroke={color} strokeWidth={1.4} fill="none" opacity={0.7} />
      </>
    ),
  };

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', backgroundColor: bg, borderRadius: size / 2 }}>
      <Svg width={size * 0.78} height={size * 0.78} viewBox="0 0 100 80">
        <G>{scenes[variant]}</G>
      </Svg>
    </View>
  );
}
