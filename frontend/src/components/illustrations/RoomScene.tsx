import React from 'react';
import { View, ViewStyle, StyleProp } from 'react-native';
import Svg, { Rect, Path, Circle, Line, G, Defs, LinearGradient, Stop, Ellipse } from 'react-native-svg';

// -----------------------------------------------------------------------
// RoomScene — a lightweight 2.5D isometric SVG scene for each room type.
//
// It's intentionally minimal: a warm floor plate + a couple of pieces of
// furniture drawn as flat isometric silhouettes. All shapes react to the
// theme accent so the same component works in light and dark modes and
// with any brand colour swap.
//
// Used by:
//   • Room detail (large hero at the top of the page)
//   • Home mini-preview (small teaser at 96px)
//   • Home Digital Twin planogram (Phase 3, tiled instances)
// -----------------------------------------------------------------------

export type RoomKind =
  | 'kitchen' | 'bathroom' | 'bedroom' | 'living_room'
  | 'laundry' | 'garage' | 'garden' | 'balcony'
  | 'office' | 'default';

type Props = {
  kind: RoomKind | string;   // string tolerated for room.key from backend
  color: string;             // main stroke / accent
  bg?: string;               // floor plate colour, defaults to color+'12'
  size?: number;             // width in px (height auto = size*0.7)
  style?: StyleProp<ViewStyle>;
};

const V = 100;   // logical viewBox size
const H = 70;

// Isometric floor plate — a subtle parallelogram to give depth.
function FloorPlate({ color, bg }: { color: string; bg: string }) {
  return (
    <>
      <Defs>
        <LinearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={bg} stopOpacity={0.9} />
          <Stop offset="1" stopColor={bg} stopOpacity={0.3} />
        </LinearGradient>
      </Defs>
      <Path
        d={`M 15 ${H - 6} L 50 ${H - 22} L 85 ${H - 6} L 50 ${H + 10} Z`}
        fill="url(#floor)"
        stroke={color}
        strokeWidth={1}
        strokeOpacity={0.35}
      />
    </>
  );
}

export default function RoomScene({ kind, color, bg, size = 160, style }: Props) {
  const plate = bg ?? color + '18';
  const key = normaliseKind(kind);

  const scenes: Record<RoomKind, React.ReactNode> = {
    kitchen: (
      <G>
        {/* Counter island */}
        <Path d="M 32 42 L 60 30 L 78 38 L 50 52 Z" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.4} />
        <Path d="M 50 52 L 50 60 L 78 46 L 78 38 Z" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.4} />
        {/* Cooktop rings */}
        <Circle cx="52" cy="42" r="1.6" fill={color} />
        <Circle cx="58" cy="45" r="1.6" fill={color} />
        {/* Wall unit */}
        <Path d="M 20 24 L 42 14 L 42 22 L 20 32 Z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={1.2} />
        <Path d="M 20 32 L 20 24 L 42 14 L 42 22" fill="none" stroke={color} strokeWidth={1.2} />
      </G>
    ),
    bathroom: (
      <G>
        {/* Bathtub (isometric) */}
        <Path d="M 24 42 L 44 32 L 74 42 L 54 52 Z" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.4} />
        <Path d="M 30 42 L 46 34 L 68 42 L 52 50 Z" fill={color} fillOpacity={0.05} stroke={color} strokeWidth={1} />
        <Path d="M 54 52 L 54 58 L 74 48 L 74 42 Z" fill={color} fillOpacity={0.3} stroke={color} strokeWidth={1.4} />
        {/* Faucet drop */}
        <Circle cx="63" cy="42" r="1.2" fill={color} />
        {/* Mirror on wall */}
        <Rect x="18" y="18" width="18" height="10" rx="1" fill="none" stroke={color} strokeWidth={1.2} opacity={0.6} />
      </G>
    ),
    bedroom: (
      <G>
        {/* Bed base */}
        <Path d="M 22 44 L 56 28 L 84 42 L 50 58 Z" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.4} />
        <Path d="M 50 58 L 50 62 L 84 46 L 84 42 Z" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.4} />
        {/* Pillow */}
        <Path d="M 30 40 L 42 34 L 50 38 L 38 44 Z" fill={color} fillOpacity={0.55} />
        {/* Blanket edge */}
        <Path d="M 42 46 L 58 38 L 78 46 L 62 54 Z" fill={color} fillOpacity={0.28} />
      </G>
    ),
    living_room: (
      <G>
        {/* Sofa */}
        <Path d="M 20 44 L 46 32 L 76 42 L 50 54 Z" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.4} />
        <Path d="M 50 54 L 50 60 L 76 48 L 76 42 Z" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.4} />
        <Path d="M 20 44 L 20 50 L 50 60 L 50 54 Z" fill={color} fillOpacity={0.4} stroke={color} strokeWidth={1.4} />
        {/* Cushions */}
        <Path d="M 30 42 L 40 38 L 44 40 L 34 44 Z" fill={color} fillOpacity={0.55} />
        <Path d="M 46 38 L 56 34 L 60 36 L 50 40 Z" fill={color} fillOpacity={0.55} />
        {/* TV on wall */}
        <Rect x="24" y="14" width="18" height="10" rx="1" fill="none" stroke={color} strokeWidth={1.2} opacity={0.5} />
      </G>
    ),
    laundry: (
      <G>
        {/* Washing machine */}
        <Path d="M 34 40 L 44 34 L 60 42 L 50 48 Z" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.4} />
        <Path d="M 50 48 L 50 60 L 60 54 L 60 42 Z" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.4} />
        <Path d="M 34 40 L 34 52 L 50 60 L 50 48 Z" fill={color} fillOpacity={0.4} stroke={color} strokeWidth={1.4} />
        {/* Porthole */}
        <Ellipse cx="42" cy="49" rx="4" ry="3" fill={color} fillOpacity={0.15} stroke={color} strokeWidth={1.1} />
        {/* Detergent bottle */}
        <Path d="M 66 42 L 68 42 L 70 40 L 68 38 L 66 40 Z" fill={color} fillOpacity={0.7} />
      </G>
    ),
    garage: (
      <G>
        {/* Car silhouette isometric */}
        <Path d="M 22 46 L 40 34 L 68 42 L 50 54 Z" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.4} />
        <Path d="M 30 40 L 42 34 L 60 40 L 48 46 Z" fill={color} fillOpacity={0.32} />
        {/* Wheels */}
        <Circle cx="28" cy="52" r="3" fill={color} fillOpacity={0.7} />
        <Circle cx="62" cy="52" r="3" fill={color} fillOpacity={0.7} />
      </G>
    ),
    garden: (
      <G>
        {/* Ground line */}
        <Path d="M 16 54 L 50 40 L 84 54 L 50 68 Z" fill={color} fillOpacity={0.15} stroke={color} strokeWidth={1.2} />
        {/* Bush left */}
        <Circle cx="28" cy="46" r="5" fill={color} fillOpacity={0.5} />
        <Circle cx="32" cy="42" r="4" fill={color} fillOpacity={0.6} />
        {/* Tree right */}
        <Line x1="66" y1="40" x2="66" y2="52" stroke={color} strokeWidth={1.4} />
        <Circle cx="66" cy="34" r="6" fill={color} fillOpacity={0.55} />
        <Circle cx="70" cy="32" r="4" fill={color} fillOpacity={0.7} />
      </G>
    ),
    balcony: (
      <G>
        {/* Railing */}
        <Line x1="18" y1="26" x2="82" y2="26" stroke={color} strokeWidth={1.5} />
        <Line x1="22" y1="26" x2="22" y2="46" stroke={color} strokeWidth={1.2} opacity={0.5} />
        <Line x1="40" y1="26" x2="40" y2="46" stroke={color} strokeWidth={1.2} opacity={0.5} />
        <Line x1="60" y1="26" x2="60" y2="46" stroke={color} strokeWidth={1.2} opacity={0.5} />
        <Line x1="78" y1="26" x2="78" y2="46" stroke={color} strokeWidth={1.2} opacity={0.5} />
        {/* Small potted plant */}
        <Path d="M 46 40 L 46 46 L 54 46 L 54 40 Z" fill={color} fillOpacity={0.4} />
        <Circle cx="50" cy="36" r="4" fill={color} fillOpacity={0.65} />
      </G>
    ),
    office: (
      <G>
        {/* Desk isometric */}
        <Path d="M 24 42 L 46 32 L 78 42 L 56 52 Z" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.4} />
        <Path d="M 56 52 L 56 60 L 78 48 L 78 42 Z" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.4} />
        {/* Monitor */}
        <Rect x="44" y="24" width="20" height="12" rx="1" fill={color} fillOpacity={0.55} stroke={color} strokeWidth={1.2} />
        <Line x1="54" y1="36" x2="54" y2="42" stroke={color} strokeWidth={1.2} />
      </G>
    ),
    default: (
      <G>
        {/* Generic room — simple box + door */}
        <Path d="M 22 22 L 78 22 L 78 54 L 22 54 Z" fill="none" stroke={color} strokeWidth={1.5} opacity={0.6} />
        <Path d="M 30 54 L 30 40 L 42 40 L 42 54" fill="none" stroke={color} strokeWidth={1.4} />
        <Circle cx="40" cy="47" r="0.8" fill={color} />
      </G>
    ),
  };

  const w = size;
  const h = Math.round(size * (H / V));

  return (
    <View style={[{ width: w, height: h, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Svg width={w} height={h} viewBox={`0 0 ${V} ${H}`} preserveAspectRatio="xMidYMid meet">
        <FloorPlate color={color} bg={plate} />
        {scenes[key]}
      </Svg>
    </View>
  );
}

function normaliseKind(k: string | RoomKind): RoomKind {
  const K = String(k || '').toLowerCase();
  if (K.includes('kitchen') || K.includes('cucina')) return 'kitchen';
  if (K.includes('bath') || K.includes('bagno')) return 'bathroom';
  if (K.includes('bed') || K.includes('camera')) return 'bedroom';
  if (K.includes('living') || K.includes('soggiorno') || K.includes('salon') || K.includes('lounge')) return 'living_room';
  if (K.includes('laundry') || K.includes('lavan')) return 'laundry';
  if (K.includes('garage')) return 'garage';
  if (K.includes('garden') || K.includes('giardino') || K.includes('jardin')) return 'garden';
  if (K.includes('balcony') || K.includes('balcone') || K.includes('terraz')) return 'balcony';
  if (K.includes('office') || K.includes('ufficio') || K.includes('study') || K.includes('studio')) return 'office';
  return 'default';
}
