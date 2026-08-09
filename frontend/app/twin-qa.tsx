import React from 'react';
import { View, Text, StyleSheet, ScrollView, Image as RNImage } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { spacing, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { isoAsset } from '@/src/assets/roomIsoAssets';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// QA SHEET — 9 rooms on identical diamond cells.
//
// Purpose: verify the modular uniformity acceptance rule:
//   "If I look at 9 empty rooms (mentally removing the furniture),
//    the floors must look like the same diamond duplicated 9 times."
//
// Each room is rendered with the SAME diamond footprint drawn behind it,
// so any deviation in iso angle / floor size / wall height is instantly
// visible.
// -----------------------------------------------------------------------

const ROOMS: { key: CanonicalRoom; label: string; size: [number, number]; contentScale: number }[] = [
  { key: 'living_room', label: 'Living Room', size: [913, 889],  contentScale: 1.006 },
  { key: 'kitchen',     label: 'Kitchen',     size: [871, 740],  contentScale: 0.993 },
  { key: 'bedroom',     label: 'Bedroom',     size: [873, 792],  contentScale: 1.000 },
  { key: 'bathroom',    label: 'Bathroom',    size: [814, 724],  contentScale: 1.007 },
  { key: 'laundry',     label: 'Laundry',     size: [745, 714],  contentScale: 0.984 },
  { key: 'office',      label: 'Office',      size: [849, 890],  contentScale: 0.963 },
  { key: 'garage',      label: 'Garage',      size: [897, 873],  contentScale: 0.979 },
  { key: 'garden',      label: 'Garden',      size: [818, 776],  contentScale: 1.073 },
  { key: 'balcony',     label: 'Balcony',     size: [842, 706],  contentScale: 1.020 },
];

// One shared reference — matches the POC v3 constants exactly.
const TILE_W = 130;
const TILE_H = TILE_W / 2;
const CELL_W = 170;   // total tile viewport
const CELL_H = 190;

const ROOM_FLOOR = { center_u: 0.5, center_v: 0.67, half_w: 0.5 } as const;

function renderRect(size: [number, number], contentScale: number) {
  const [aw, ah] = size;
  const baseScale = (TILE_W / 2) / (ROOM_FLOOR.half_w * aw);
  const scale = baseScale * contentScale;
  const w = aw * scale;
  const h = ah * scale;
  const localX = ROOM_FLOOR.center_u * w;
  const localY = ROOM_FLOOR.center_v * h;
  return { x: -localX, y: -localY, width: w, height: h };
}

export default function TwinQAScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  const cellCX = CELL_W / 2;
  const cellCY = CELL_H * 0.65;

  const diamondPath = `M ${cellCX} ${cellCY - TILE_H / 2}
                       L ${cellCX + TILE_W / 2} ${cellCY}
                       L ${cellCX} ${cellCY + TILE_H / 2}
                       L ${cellCX - TILE_W / 2} ${cellCY} Z`;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>QA SHEET</Text>
            <Text style={[typography.heading, { color: colors.onSurface }]}>Room modular uniformity</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.md }}>
        <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, textAlign: 'center', marginBottom: spacing.md }]}>
          Every room on the SAME diamond cell. If floors look identical
          when you mentally remove the furniture → PASS.
        </Text>

        <View style={styles.grid}>
          {ROOMS.map(r => {
            const rect = renderRect(r.size, r.contentScale);
            return (
              <View key={r.key} style={[styles.cell, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
                {/* Reference diamond drawn UNDER the asset */}
                <Svg width={CELL_W} height={CELL_H} style={StyleSheet.absoluteFill}>
                  <Path
                    d={diamondPath}
                    stroke={colors.brandPrimary}
                    strokeOpacity={0.55}
                    strokeWidth={1.4}
                    strokeDasharray="5 4"
                    fill={colors.brandPrimary}
                    fillOpacity={0.10}
                  />
                </Svg>

                {/* Room asset — floor centre aligned with diamond centre */}
                <View
                  style={{
                    position: 'absolute',
                    left: cellCX + rect.x,
                    top: cellCY + rect.y,
                    width: rect.width,
                    height: rect.height,
                  }}
                  pointerEvents="none"
                >
                  <RNImage
                    source={isoAsset(r.key)}
                    style={{ width: '100%', height: '100%' }}
                    resizeMode="stretch"
                  />
                </View>

                {/* Label */}
                <View style={styles.labelWrap}>
                  <Text style={[typography.caption, { color: colors.onSurface, fontWeight: '700' }]}>
                    {r.label}
                  </Text>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 9, marginTop: 1 }}>
                    cs={r.contentScale.toFixed(3)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
  },
  cell: {
    width: CELL_W,
    height: CELL_H,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  labelWrap: {
    position: 'absolute',
    left: 0, right: 0, bottom: 4,
    alignItems: 'center',
  },
});
