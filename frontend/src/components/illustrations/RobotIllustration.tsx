import React from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Line, Rect } from 'react-native-svg';

// -----------------------------------------------------------------------
// RobotIllustration — 3 SVG icons for the "robot vacuum" onboarding step.
//   • none        → empty room outline (no robot).
//   • vacuum      → disc-shaped bot with dust particles behind.
//   • vacuum_mop  → disc-shaped bot with dust + water droplets.
// -----------------------------------------------------------------------

type Variant = 'none' | 'vacuum' | 'vacuum_mop';

type Props = {
  variant: Variant;
  size?: number;
  color: string;
};

export default function RobotIllustration({ variant, size = 72, color }: Props) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size * 0.82} height={size * 0.82} viewBox="0 0 100 100">
        {/* Floor line — shared by all variants */}
        <Line x1="14" y1="78" x2="86" y2="78" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.4} />

        {variant === 'none' && (
          <>
            {/* Simple floor tile pattern, no robot */}
            <Line x1="26" y1="70" x2="26" y2="78" stroke={color} strokeWidth={1.4} opacity={0.35} />
            <Line x1="50" y1="70" x2="50" y2="78" stroke={color} strokeWidth={1.4} opacity={0.35} />
            <Line x1="74" y1="70" x2="74" y2="78" stroke={color} strokeWidth={1.4} opacity={0.35} />
            <Line x1="14" y1="70" x2="86" y2="70" stroke={color} strokeWidth={1.4} opacity={0.35} />
          </>
        )}

        {(variant === 'vacuum' || variant === 'vacuum_mop') && (
          <>
            {/* Robot disc */}
            <Circle cx="50" cy="66" r="14" fill={color} opacity={0.16} />
            <Circle cx="50" cy="66" r="14" stroke={color} strokeWidth={2.2} fill="none" />
            {/* Center sensor */}
            <Circle cx="50" cy="62" r="2.2" fill={color} />
            {/* Bumper stripe */}
            <Path d="M 40 68 A 12 12 0 0 0 60 68" stroke={color} strokeWidth={1.4} fill="none" opacity={0.6} />
            {/* Dust motes trailing behind */}
            <Circle cx="28" cy="72" r="1.6" fill={color} opacity={0.55} />
            <Circle cx="24" cy="76" r="1.2" fill={color} opacity={0.4} />
            <Circle cx="20" cy="72" r="1.4" fill={color} opacity={0.3} />
          </>
        )}

        {variant === 'vacuum_mop' && (
          <>
            {/* Water droplets sweeping in front */}
            <Path d="M 72 74 C 72 76 74 76 74 74 C 74 72 73 71 72 71 C 71 71 72 72 72 74 Z" fill={color} opacity={0.75} />
            <Path d="M 80 76 C 80 77.5 81.5 77.5 81.5 76 C 81.5 74.6 81 74 80 74 Z" fill={color} opacity={0.5} />
          </>
        )}
      </Svg>
    </View>
  );
}
