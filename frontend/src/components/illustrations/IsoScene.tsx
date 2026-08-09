import React from 'react';
import { View, ViewStyle, StyleProp } from 'react-native';
import Svg, { Rect, Path, Circle, Line, G, Defs, LinearGradient, Stop, RadialGradient, Ellipse, ClipPath } from 'react-native-svg';

// -----------------------------------------------------------------------
// IsoScene v2 — House Object System (Phase 2.5/3 sample).
//
// A single component that renders every room type as a small isometric
// diorama at three levels of detail:
//   • 'micro'   → tile inside the Home Digital Twin planogram
//   • 'medium'  → mini-preview strip / listings
//   • 'large'   → room detail hero (rich furniture, walls, light)
//
// This file currently ships ONE fully-detailed room (kitchen) as the
// visual-language sample. Other rooms fall back to a placeholder frame
// until the kitchen quality bar is approved.
// -----------------------------------------------------------------------

export type RoomKind =
  | 'kitchen' | 'bathroom' | 'bedroom' | 'living_room'
  | 'laundry' | 'garage' | 'garden' | 'balcony'
  | 'office' | 'default';

export type IsoDetail = 'micro' | 'medium' | 'large';

type Props = {
  kind: RoomKind | string;
  color: string;               // primary accent (used for signage / status)
  size?: number;               // width in px; height auto = 0.72 * width
  detail?: IsoDetail;
  style?: StyleProp<ViewStyle>;
};

// Warm-ivory + sage palette anchors used by every room. Kept as a single
// source of truth so the entire house shares one lighting/temperature.
const PALETTE = {
  floorLight: '#EDE4D3',
  floorDark:  '#D6C7AD',
  wallLight:  '#F3EBDA',
  wallShade:  '#E6D8BC',
  wallDeep:   '#CBB791',
  wood:       '#B08858',
  woodDark:   '#8A6740',
  metal:      '#C7C4BC',
  metalDark:  '#7F7E79',
  glass:      '#DCE7EE',
  green:      '#4A7A5D',
  greenDark:  '#2E5A43',
  black:      '#1F1B18',
  cream:      '#F8F1E4',
  shadow:     '#1F1B1815',
};

// -----------------------------------------------------------------------
// KITCHEN — flagship sample scene.
//
// Composition (isometric, 30° axis):
//   • Two walls (left + back) with soft shading
//   • Tiled floor
//   • L-shaped cabinet against back+left wall
//   • Cooktop + oven combo (front-left)
//   • Range hood mounted to back wall above cooktop
//   • Fridge tall unit against left wall
//   • Central island with counter top and two stools
//   • Window on back wall with warm sunlight rays
//   • Small plant, cutting board, condiments, coffee cup
//   • Grounded soft shadows under objects
// -----------------------------------------------------------------------

function KitchenScene({ color, detail }: { color: string; detail: IsoDetail }) {
  const showDetail = detail !== 'micro';
  const richDetail = detail === 'large';

  return (
    <G>
      <Defs>
        {/* Floor tiling gradient */}
        <LinearGradient id="k-floor" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={PALETTE.floorLight} />
          <Stop offset="1" stopColor={PALETTE.floorDark} />
        </LinearGradient>
        <LinearGradient id="k-wall-back" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={PALETTE.wallLight} />
          <Stop offset="1" stopColor={PALETTE.wallShade} />
        </LinearGradient>
        <LinearGradient id="k-wall-left" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={PALETTE.wallShade} />
          <Stop offset="1" stopColor={PALETTE.wallDeep} />
        </LinearGradient>
        <LinearGradient id="k-cabinet-top" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={PALETTE.wallLight} />
          <Stop offset="1" stopColor={PALETTE.cream} />
        </LinearGradient>
        <LinearGradient id="k-cabinet-front" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F3EDE0" />
          <Stop offset="1" stopColor="#D9CDB6" />
        </LinearGradient>
        <LinearGradient id="k-cabinet-side" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#D9CDB6" />
          <Stop offset="1" stopColor="#B9A889" />
        </LinearGradient>
        <LinearGradient id="k-counter-top" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#3A3630" />
          <Stop offset="1" stopColor="#1F1B18" />
        </LinearGradient>
        <LinearGradient id="k-fridge-front" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#EFEBE3" />
          <Stop offset="1" stopColor="#C9C4B9" />
        </LinearGradient>
        <RadialGradient id="k-sunlight" cx="0.5" cy="0.2" r="0.9">
          <Stop offset="0" stopColor="#FFF5D9" stopOpacity="0.8" />
          <Stop offset="0.7" stopColor="#FFF5D9" stopOpacity="0" />
        </RadialGradient>
      </Defs>

      {/* Sunlight halo behind the scene */}
      {showDetail && (
        <Rect x="0" y="0" width="200" height="200" fill="url(#k-sunlight)" />
      )}

      {/* ============ WALLS ============ */}
      {/* Back wall (large diamond receding to the right) */}
      <Path d="M 100 10 L 180 55 L 180 105 L 100 60 Z" fill="url(#k-wall-back)" />
      {/* Left wall (receding to the left) */}
      <Path d="M 100 10 L 20 55 L 20 105 L 100 60 Z" fill="url(#k-wall-left)" />
      {/* Wall corner seam */}
      <Line x1="100" y1="10" x2="100" y2="60" stroke={PALETTE.wallDeep} strokeWidth="0.5" opacity="0.6" />

      {/* Skirting board */}
      <Path d="M 100 60 L 180 105 L 180 108 L 100 63 Z" fill={PALETTE.woodDark} opacity="0.35" />
      <Path d="M 100 60 L 20 105 L 20 108 L 100 63 Z" fill={PALETTE.woodDark} opacity="0.5" />

      {/* ============ FLOOR ============ */}
      <Path d="M 100 60 L 180 105 L 100 150 L 20 105 Z" fill="url(#k-floor)" />
      {/* Tiling lines */}
      {showDetail && (
        <G opacity="0.28" stroke={PALETTE.woodDark} strokeWidth="0.35">
          <Line x1="60" y1="82" x2="140" y2="127" />
          <Line x1="80" y1="94" x2="160" y2="139" />
          <Line x1="120" y1="94" x2="40" y2="139" />
          <Line x1="140" y1="82" x2="60" y2="127" />
        </G>
      )}

      {/* ============ BACK WALL WINDOW ============ */}
      {showDetail && (
        <G>
          <Path d="M 120 20 L 165 45 L 165 65 L 120 40 Z" fill={PALETTE.glass} opacity="0.85" />
          <Path d="M 120 20 L 165 45 L 165 65 L 120 40 Z" fill="none" stroke={PALETTE.wallDeep} strokeWidth="1" />
          {/* Mullions */}
          <Line x1="142" y1="32" x2="142" y2="52" stroke={PALETTE.wallDeep} strokeWidth="0.8" />
          <Line x1="120" y1="30" x2="165" y2="55" stroke={PALETTE.wallDeep} strokeWidth="0.8" />
          {/* Warm sun spill on floor from window */}
          <Path d="M 130 60 L 165 80 L 145 92 L 110 72 Z" fill="#FFE9B0" opacity="0.25" />
        </G>
      )}

      {/* ============ FRIDGE (left wall) ============ */}
      {/* Tall body */}
      <Path d="M 40 44 L 62 56 L 62 118 L 40 106 Z" fill="url(#k-fridge-front)" />
      <Path d="M 40 44 L 32 48 L 32 110 L 40 106 Z" fill={PALETTE.wallDeep} opacity="0.55" />
      <Path d="M 40 44 L 62 56 L 54 60 L 32 48 Z" fill={PALETTE.cream} />
      {/* Door split line */}
      <Line x1="40" y1="82" x2="62" y2="94" stroke={PALETTE.metalDark} strokeWidth="0.6" opacity="0.55" />
      {/* Handles */}
      <Line x1="55" y1="60" x2="55" y2="76" stroke={PALETTE.metalDark} strokeWidth="1.4" strokeLinecap="round" />
      <Line x1="55" y1="98" x2="55" y2="112" stroke={PALETTE.metalDark} strokeWidth="1.4" strokeLinecap="round" />

      {/* ============ LEFT COUNTER (running under left wall) ============ */}
      {/* Cabinet body */}
      <Path d="M 62 78 L 100 100 L 100 130 L 62 108 Z" fill="url(#k-cabinet-front)" />
      <Path d="M 62 78 L 100 60 L 100 100 Z" fill="url(#k-cabinet-top)" opacity="0.85" />
      {/* Counter surface */}
      <Path d="M 60 75 L 102 55 L 102 60 L 60 80 Z" fill="url(#k-counter-top)" />
      <Path d="M 62 78 L 100 58 L 100 62 L 62 82 Z" fill={PALETTE.black} opacity="0.6" />
      {/* Cabinet door lines */}
      {showDetail && (
        <G>
          <Line x1="74" y1="86" x2="74" y2="115" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.5" />
          <Line x1="86" y1="93" x2="86" y2="122" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.5" />
          {/* Tiny handles */}
          <Circle cx="72" cy="100" r="0.7" fill={PALETTE.metalDark} />
          <Circle cx="84" cy="107" r="0.7" fill={PALETTE.metalDark} />
        </G>
      )}

      {/* ============ COOKTOP + HOOD ============ */}
      {showDetail && (
        <G>
          {/* Cooktop surface on counter */}
          <Path d="M 68 78 L 88 68 L 90 70 L 70 80 Z" fill={PALETTE.black} />
          {/* Burners */}
          <Circle cx="74" cy="76" r="1.4" fill={PALETTE.metalDark} />
          <Circle cx="82" cy="72" r="1.4" fill={PALETTE.metalDark} />
          <Circle cx="78" cy="79" r="1.1" fill={PALETTE.metalDark} />
          <Circle cx="86" cy="75" r="1.1" fill={PALETTE.metalDark} />
          {/* Range hood mounted to back wall */}
          <Path d="M 65 30 L 92 44 L 92 52 L 65 38 Z" fill={PALETTE.metal} stroke={PALETTE.metalDark} strokeWidth="0.5" />
          <Path d="M 65 38 L 92 52 L 86 60 L 71 52 Z" fill={PALETTE.metal} opacity="0.8" />
          <Line x1="70" y1="52" x2="88" y2="60" stroke={PALETTE.metalDark} strokeWidth="0.4" opacity="0.6" />
        </G>
      )}

      {/* ============ RIGHT SIDE — OVEN + BACK CABINETS ============ */}
      {/* Back wall cabinets */}
      <Path d="M 100 60 L 160 90 L 160 116 L 100 86 Z" fill="url(#k-cabinet-front)" />
      <Path d="M 100 60 L 160 40 L 160 90 L 100 60 Z" fill="url(#k-cabinet-top)" opacity="0.4" />
      {/* Counter surface */}
      <Path d="M 98 56 L 162 36 L 162 42 L 98 62 Z" fill="url(#k-counter-top)" />
      <Path d="M 100 60 L 160 40 L 160 44 L 100 64 Z" fill={PALETTE.black} opacity="0.55" />
      {/* Cabinet vertical seams */}
      {showDetail && (
        <G>
          <Line x1="118" y1="69" x2="118" y2="96" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.55" />
          <Line x1="136" y1="78" x2="136" y2="105" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.55" />
          <Circle cx="116" cy="82" r="0.7" fill={PALETTE.metalDark} />
          <Circle cx="134" cy="91" r="0.7" fill={PALETTE.metalDark} />
        </G>
      )}

      {/* Oven built into right side */}
      {showDetail && (
        <G>
          <Path d="M 122 78 L 148 91 L 148 106 L 122 93 Z" fill={PALETTE.black} />
          <Path d="M 125 82 L 145 92 L 145 103 L 125 93 Z" fill="#2B2622" stroke={PALETTE.metalDark} strokeWidth="0.4" />
          <Line x1="126" y1="87" x2="146" y2="97" stroke={PALETTE.metal} strokeWidth="1" opacity="0.6" strokeLinecap="round" />
        </G>
      )}

      {/* ============ CENTRAL ISLAND ============ */}
      {showDetail && (
        <G>
          {/* Base */}
          <Path d="M 70 108 L 130 138 L 130 118 L 70 88 Z" fill="url(#k-cabinet-front)" />
          <Path d="M 70 108 L 130 78 L 130 118 L 70 88 Z" fill="url(#k-cabinet-top)" />
          <Path d="M 70 108 L 130 138 L 105 152 L 45 122 Z" fill="url(#k-cabinet-side)" opacity="0.85" />
          {/* Countertop */}
          <Path d="M 68 105 L 132 73 L 132 78 L 68 110 Z" fill="url(#k-counter-top)" />
          <Path d="M 70 108 L 130 78 L 130 82 L 70 112 Z" fill={PALETTE.black} opacity="0.65" />
          {/* Panel seams */}
          <Line x1="90" y1="98" x2="90" y2="128" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.55" />
          <Line x1="110" y1="108" x2="110" y2="138" stroke={PALETTE.woodDark} strokeWidth="0.4" opacity="0.55" />

          {/* Cutting board + veggies */}
          {richDetail && (
            <>
              <Path d="M 84 90 L 108 78 L 116 82 L 92 94 Z" fill={PALETTE.wood} />
              <Circle cx="100" cy="86" r="1.6" fill={PALETTE.green} />
              <Circle cx="104" cy="84" r="1.2" fill="#B84C3F" />
            </>
          )}

          {/* Coffee cup */}
          {richDetail && (
            <>
              <Ellipse cx="122" cy="79" rx="3.4" ry="1.6" fill={PALETTE.cream} stroke={PALETTE.woodDark} strokeWidth="0.4" />
              <Ellipse cx="122" cy="79" rx="2.5" ry="1.1" fill="#5A3B1E" />
            </>
          )}

          {/* Two stools */}
          <G>
            <Ellipse cx="55" cy="140" rx="6" ry="3" fill={PALETTE.wood} stroke={PALETTE.woodDark} strokeWidth="0.5" />
            <Path d="M 52 142 L 52 152 M 58 142 L 58 152 M 55 143 L 55 154" stroke={PALETTE.woodDark} strokeWidth="0.8" />
          </G>
          <G>
            <Ellipse cx="80" cy="153" rx="6" ry="3" fill={PALETTE.wood} stroke={PALETTE.woodDark} strokeWidth="0.5" />
            <Path d="M 77 155 L 77 165 M 83 155 L 83 165 M 80 156 L 80 167" stroke={PALETTE.woodDark} strokeWidth="0.8" />
          </G>

          {/* Pendant lights above the island */}
          <Line x1="90" y1="15" x2="90" y2="72" stroke={PALETTE.metalDark} strokeWidth="0.5" />
          <Path d="M 88 72 L 92 72 L 94 78 L 86 78 Z" fill={color} opacity="0.85" />
          <Line x1="110" y1="15" x2="110" y2="80" stroke={PALETTE.metalDark} strokeWidth="0.5" />
          <Path d="M 108 80 L 112 80 L 114 86 L 106 86 Z" fill={color} opacity="0.7" />

          {/* Small plant on the counter */}
          {richDetail && (
            <G>
              <Path d="M 58 84 L 66 88 L 65 92 L 57 88 Z" fill={PALETTE.woodDark} />
              <Path d="M 60 82 C 60 78 64 78 63 82 M 62 81 C 62 76 66 77 64 82" stroke={PALETTE.greenDark} strokeWidth="1" fill="none" strokeLinecap="round" />
              <Circle cx="61" cy="79" r="1.6" fill={PALETTE.green} />
              <Circle cx="63" cy="78" r="1.4" fill={PALETTE.greenDark} />
            </G>
          )}
        </G>
      )}

      {/* ============ SOFT GROUND SHADOWS ============ */}
      {showDetail && (
        <G opacity="0.18">
          <Ellipse cx="55" cy="118" rx="14" ry="3.5" fill={PALETTE.black} />
          <Ellipse cx="100" cy="140" rx="34" ry="6" fill={PALETTE.black} />
          <Ellipse cx="135" cy="112" rx="18" ry="4" fill={PALETTE.black} />
        </G>
      )}
    </G>
  );
}

// -----------------------------------------------------------------------
// Placeholder frame — used for every non-yet-implemented kind. Keeps the
// component API stable and lets us light up rooms one at a time after
// the kitchen has been validated.
// -----------------------------------------------------------------------
function PlaceholderScene({ color }: { color: string }) {
  return (
    <G>
      <Defs>
        <LinearGradient id="p-floor" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={PALETTE.floorLight} />
          <Stop offset="1" stopColor={PALETTE.floorDark} />
        </LinearGradient>
      </Defs>
      <Path d="M 100 10 L 180 55 L 180 105 L 100 60 Z" fill={PALETTE.wallLight} />
      <Path d="M 100 10 L 20 55 L 20 105 L 100 60 Z" fill={PALETTE.wallShade} />
      <Path d="M 100 60 L 180 105 L 100 150 L 20 105 Z" fill="url(#p-floor)" />
      <Circle cx="100" cy="105" r="6" fill={color} opacity="0.55" />
      <Circle cx="100" cy="105" r="10" fill="none" stroke={color} strokeWidth="1" opacity="0.4" />
    </G>
  );
}

// -----------------------------------------------------------------------
// Public component
// -----------------------------------------------------------------------

export default function IsoScene({ kind, color, size = 200, detail = 'medium', style }: Props) {
  const K = normalise(kind);
  const w = size;
  const h = Math.round(size * 0.72);

  const scene = (() => {
    if (K === 'kitchen') return <KitchenScene color={color} detail={detail} />;
    return <PlaceholderScene color={color} />;
  })();

  return (
    <View style={[{ width: w, height: h, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Svg width={w} height={h} viewBox="0 0 200 160" preserveAspectRatio="xMidYMid meet">
        {scene}
      </Svg>
    </View>
  );
}

function normalise(k: string | RoomKind): RoomKind {
  const K = String(k || '').toLowerCase();
  if (K.includes('kitchen') || K.includes('cucina')) return 'kitchen';
  if (K.includes('bath') || K.includes('bagno')) return 'bathroom';
  if (K.includes('bed') || K.includes('camera')) return 'bedroom';
  if (K.includes('living') || K.includes('soggiorno') || K.includes('salon') || K.includes('lounge')) return 'living_room';
  if (K.includes('laundry') || K.includes('lavan')) return 'laundry';
  if (K.includes('garage')) return 'garage';
  if (K.includes('garden') || K.includes('giardino')) return 'garden';
  if (K.includes('balcony') || K.includes('balcone') || K.includes('terraz')) return 'balcony';
  if (K.includes('office') || K.includes('ufficio') || K.includes('study') || K.includes('studio')) return 'office';
  return 'default';
}
