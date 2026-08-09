import React from 'react';
import { View } from 'react-native';
import Svg, { Path, Circle, G, Line } from 'react-native-svg';

// -----------------------------------------------------------------------
// PaceIllustration — 4 illustrations for the "Daily rhythm" onboarding.
//
// Each variant is a minimal arc + growing dot pattern that visually maps
// to the level of intensity chosen (minimum → intense). This replaces the
// old 🌱🌿⚡🔥 emoji chips with something that feels editorial.
// -----------------------------------------------------------------------

type Variant = 'minimum' | 'light' | 'steady' | 'intense';

type Props = {
  variant: Variant;
  size?: number;
  color: string;
};

const CONFIG: Record<Variant, { dots: number; arcSweep: number; pulse: number }> = {
  minimum:  { dots: 1, arcSweep: 30,  pulse: 0.4 },
  light:    { dots: 2, arcSweep: 90,  pulse: 0.6 },
  steady:   { dots: 3, arcSweep: 150, pulse: 0.8 },
  intense:  { dots: 4, arcSweep: 210, pulse: 1.0 },
};

export default function PaceIllustration({ variant, size = 72, color }: Props) {
  const cfg = CONFIG[variant];
  const cx = 50;
  const cy = 50;
  const r = 30;

  // Arc from -180° (left) sweeping clockwise by `arcSweep` degrees.
  const start = -180;
  const end = start + cfg.arcSweep;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const sx = cx + r * Math.cos(rad(start));
  const sy = cy + r * Math.sin(rad(start));
  const ex = cx + r * Math.cos(rad(end));
  const ey = cy + r * Math.sin(rad(end));
  const largeArc = cfg.arcSweep > 180 ? 1 : 0;
  const arcPath = `M ${sx} ${sy} A ${r} ${r} 0 ${largeArc} 1 ${ex} ${ey}`;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size * 0.82} height={size * 0.82} viewBox="0 0 100 100">
        <G>
          {/* Full soft ring for reference */}
          <Circle cx={cx} cy={cy} r={r} stroke={color} strokeOpacity={0.14} strokeWidth={4} fill="none" />
          {/* Active arc */}
          <Path d={arcPath} stroke={color} strokeWidth={4.5} strokeLinecap="round" fill="none" />
          {/* Growing set of dots representing the intensity level */}
          {Array.from({ length: cfg.dots }).map((_, i) => {
            const angle = start + (cfg.arcSweep / Math.max(1, cfg.dots - 1)) * i;
            const x = cx + r * Math.cos(rad(cfg.dots === 1 ? end : angle));
            const y = cy + r * Math.sin(rad(cfg.dots === 1 ? end : angle));
            return <Circle key={i} cx={x} cy={y} r={4} fill={color} />;
          })}
          {/* Center indicator line */}
          <Line x1={cx} y1={cy + 4} x2={cx} y2={cy + 14} stroke={color} strokeWidth={2} strokeLinecap="round" opacity={0.5} />
          <Circle cx={cx} cy={cy} r={3} fill={color} />
        </G>
      </Svg>
    </View>
  );
}
