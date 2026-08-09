import React from 'react';
import { View, StyleProp, ViewStyle } from 'react-native';
import Svg, { Rect, Path, Circle, Line, G, Defs, LinearGradient, Stop, Ellipse } from 'react-native-svg';

// -----------------------------------------------------------------------
// ApplianceIllustration — minimal front-view line drawings of every
// supported appliance category. Used as the hero of the Digital Passport
// (appliance detail) and in the "Add appliance" wizard preview so the user
// literally sees the device they're about to add.
//
// All artworks share a common style: thin flat stroke + subtle fill so
// they read well over the warm ivory background and match the DS v2
// aesthetic of the redesigned onboarding.
// -----------------------------------------------------------------------

export type ApplianceKind =
  | 'ac' | 'washer' | 'dryer' | 'fridge' | 'oven'
  | 'dishwasher' | 'coffee' | 'robot_vacuum' | 'tv' | 'boiler'
  | 'microwave' | 'hood' | 'default';

type Props = {
  kind: ApplianceKind | string;
  color: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
};

const V = 100;

export default function ApplianceIllustration({ kind, color, size = 140, style }: Props) {
  const key = normalise(kind);

  const scenes: Record<ApplianceKind, React.ReactNode> = {
    // Split air conditioner — long body, louvre lines and a subtle breeze.
    ac: (
      <G>
        <Defs>
          <LinearGradient id="ac-g" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity="0.16" />
            <Stop offset="1" stopColor={color} stopOpacity="0.05" />
          </LinearGradient>
        </Defs>
        <Rect x="18" y="30" width="64" height="18" rx="4" fill="url(#ac-g)" stroke={color} strokeWidth={2} />
        <Line x1="22" y1="42" x2="78" y2="42" stroke={color} strokeWidth={1.5} strokeOpacity={0.55} />
        <Rect x="60" y="34" width="10" height="4" rx="1" fill={color} fillOpacity={0.4} />
        {/* Airflow */}
        <Path d="M 30 56 C 34 60 38 60 42 56" stroke={color} strokeWidth={1.4} fill="none" strokeLinecap="round" opacity={0.6} />
        <Path d="M 46 60 C 50 64 54 64 58 60" stroke={color} strokeWidth={1.4} fill="none" strokeLinecap="round" opacity={0.4} />
      </G>
    ),
    washer: (
      <G>
        <Rect x="24" y="18" width="52" height="70" rx="6" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Rect x="30" y="24" width="40" height="6" rx="2" fill={color} fillOpacity={0.35} />
        <Circle cx="36" cy="27" r="1.5" fill={color} />
        <Circle cx="42" cy="27" r="1.5" fill={color} />
        <Circle cx="50" cy="55" r="18" fill="none" stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="55" r="12" fill={color} fillOpacity={0.15} stroke={color} strokeWidth={1.2} />
        <Circle cx="50" cy="55" r="2.5" fill={color} />
      </G>
    ),
    dryer: (
      <G>
        <Rect x="24" y="18" width="52" height="70" rx="6" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="55" r="18" fill="none" stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="55" r="12" fill={color} fillOpacity={0.15} />
        {/* Airflow "hot" waves */}
        <Path d="M 42 48 C 44 46 46 46 48 48" stroke={color} strokeWidth={1.4} fill="none" opacity={0.7} />
        <Path d="M 52 62 C 54 60 56 60 58 62" stroke={color} strokeWidth={1.4} fill="none" opacity={0.7} />
      </G>
    ),
    fridge: (
      <G>
        <Rect x="26" y="12" width="48" height="80" rx="4" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Line x1="26" y1="42" x2="74" y2="42" stroke={color} strokeWidth={2} />
        {/* Handles */}
        <Line x1="68" y1="20" x2="68" y2="36" stroke={color} strokeWidth={2} strokeLinecap="round" />
        <Line x1="68" y1="50" x2="68" y2="82" stroke={color} strokeWidth={2} strokeLinecap="round" />
      </G>
    ),
    oven: (
      <G>
        <Rect x="20" y="24" width="60" height="60" rx="6" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Rect x="26" y="30" width="48" height="6" rx="2" fill={color} fillOpacity={0.35} />
        <Circle cx="32" cy="33" r="1.4" fill={color} />
        <Circle cx="42" cy="33" r="1.4" fill={color} />
        <Rect x="28" y="46" width="44" height="32" rx="4" fill={color} fillOpacity={0.06} stroke={color} strokeWidth={1.6} />
        {/* Flame */}
        <Path d="M 46 60 C 46 56 50 56 50 60 C 52 62 50 66 48 66 C 46 66 44 62 46 60 Z" fill={color} fillOpacity={0.55} />
      </G>
    ),
    dishwasher: (
      <G>
        <Rect x="22" y="22" width="56" height="66" rx="6" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Rect x="28" y="28" width="44" height="6" rx="2" fill={color} fillOpacity={0.35} />
        <Rect x="30" y="42" width="40" height="40" rx="3" fill="none" stroke={color} strokeWidth={1.4} opacity={0.5} />
        {/* Plates */}
        <Line x1="34" y1="52" x2="66" y2="52" stroke={color} strokeWidth={1.4} strokeLinecap="round" opacity={0.65} />
        <Line x1="34" y1="60" x2="66" y2="60" stroke={color} strokeWidth={1.4} strokeLinecap="round" opacity={0.6} />
        <Line x1="34" y1="68" x2="66" y2="68" stroke={color} strokeWidth={1.4} strokeLinecap="round" opacity={0.55} />
      </G>
    ),
    coffee: (
      <G>
        <Path d="M 30 22 L 70 22 L 66 78 L 34 78 Z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} strokeLinejoin="round" />
        <Rect x="42" y="52" width="16" height="18" rx="2" fill="none" stroke={color} strokeWidth={1.5} />
        <Line x1="50" y1="30" x2="50" y2="46" stroke={color} strokeWidth={1.6} />
        {/* Steam */}
        <Path d="M 44 16 C 46 12 50 12 48 8" stroke={color} strokeWidth={1.3} fill="none" opacity={0.6} strokeLinecap="round" />
        <Path d="M 54 16 C 56 12 52 10 54 6" stroke={color} strokeWidth={1.3} fill="none" opacity={0.5} strokeLinecap="round" />
      </G>
    ),
    robot_vacuum: (
      <G>
        <Circle cx="50" cy="60" r="28" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="60" r="20" fill="none" stroke={color} strokeWidth={1.3} opacity={0.55} />
        <Circle cx="50" cy="50" r="3" fill={color} />
        <Path d="M 30 60 A 20 20 0 0 0 70 60" stroke={color} strokeWidth={1.4} fill="none" opacity={0.6} />
      </G>
    ),
    tv: (
      <G>
        <Rect x="14" y="26" width="72" height="42" rx="4" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} />
        <Rect x="20" y="32" width="60" height="30" rx="2" fill="none" stroke={color} strokeWidth={1.2} opacity={0.5} />
        <Line x1="34" y1="72" x2="66" y2="72" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
        <Line x1="40" y1="72" x2="40" y2="80" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
        <Line x1="60" y1="72" x2="60" y2="80" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      </G>
    ),
    boiler: (
      <G>
        <Rect x="30" y="16" width="40" height="70" rx="4" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="34" r="6" fill="none" stroke={color} strokeWidth={1.4} />
        <Line x1="50" y1="30" x2="50" y2="38" stroke={color} strokeWidth={1.4} />
        <Line x1="46" y1="34" x2="54" y2="34" stroke={color} strokeWidth={1.4} />
        <Rect x="36" y="48" width="28" height="30" rx="3" fill={color} fillOpacity={0.08} stroke={color} strokeWidth={1.3} />
        <Line x1="42" y1="88" x2="42" y2="94" stroke={color} strokeWidth={2} />
        <Line x1="58" y1="88" x2="58" y2="94" stroke={color} strokeWidth={2} />
      </G>
    ),
    microwave: (
      <G>
        <Rect x="16" y="30" width="68" height="42" rx="4" fill={color} fillOpacity={0.12} stroke={color} strokeWidth={2} />
        <Rect x="22" y="36" width="42" height="30" rx="2" fill="none" stroke={color} strokeWidth={1.3} opacity={0.5} />
        <Line x1="70" y1="40" x2="70" y2="62" stroke={color} strokeWidth={1.2} opacity={0.45} />
        <Circle cx="76" cy="46" r="1.4" fill={color} />
        <Circle cx="76" cy="52" r="1.4" fill={color} />
      </G>
    ),
    hood: (
      <G>
        <Path d="M 20 20 L 80 20 L 68 40 L 32 40 Z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} strokeLinejoin="round" />
        <Rect x="32" y="40" width="36" height="10" rx="2" fill={color} fillOpacity={0.28} />
        {/* Vent lines */}
        <Line x1="38" y1="46" x2="62" y2="46" stroke={color} strokeWidth={1.2} strokeLinecap="round" opacity={0.65} />
      </G>
    ),
    default: (
      <G>
        <Rect x="24" y="26" width="52" height="52" rx="6" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} />
        <Circle cx="50" cy="52" r="6" fill="none" stroke={color} strokeWidth={1.4} />
      </G>
    ),
  };

  return (
    <View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Svg width={size * 0.9} height={size * 0.9} viewBox={`0 0 ${V} ${V}`}>
        {scenes[key]}
      </Svg>
    </View>
  );
}

function normalise(k: string): ApplianceKind {
  const K = String(k || '').toLowerCase();
  if (K.includes('ac') || K.includes('condition') || K.includes('condiziona') || K.includes('clim')) return 'ac';
  if (K === 'washer' || K.includes('lavatrice') || K.includes('washing')) return 'washer';
  if (K === 'dryer' || K.includes('asciugatrice')) return 'dryer';
  if (K === 'fridge' || K.includes('frigo') || K.includes('refriger')) return 'fridge';
  if (K === 'oven' || K.includes('forno')) return 'oven';
  if (K === 'microwave' || K.includes('microond')) return 'microwave';
  if (K === 'dishwasher' || K.includes('lavastov')) return 'dishwasher';
  if (K === 'coffee' || K.includes('caff')) return 'coffee';
  if (K === 'robot_vacuum' || K.includes('robot') || K.includes('vacuum')) return 'robot_vacuum';
  if (K === 'tv' || K.includes('television')) return 'tv';
  if (K === 'boiler' || K.includes('caldaia')) return 'boiler';
  if (K === 'hood' || K.includes('cappa') || K.includes('extract')) return 'hood';
  return 'default';
}
