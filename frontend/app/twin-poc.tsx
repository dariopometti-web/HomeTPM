import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Image as RNImage } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';

import { spacing, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { isoAsset, isoGeometry, isoProject, isoRenderRect } from '@/src/assets/roomIsoAssets';
import { CanonicalRoom } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// Twin POC — Bedroom + Living Room isometric compositor test.
//
// Goal: prove the isometric renderer can compose the existing (untouched)
// nano-banana WebPs into a single continuous house. When the two rooms
// are placed on adjacent grid cells their FLOOR DIAMONDS SHARE AN EDGE
// (ConnectLife-style joined silhouette).
//
// This screen is not part of the production Editor — it's a controlled
// laboratory to validate the compositor before wiring it into HouseTwin
// and Twin Editor.
// -----------------------------------------------------------------------

type PocPlacement = {
  id: string;
  room_key: CanonicalRoom;
  gx: number;
  gy: number;
  w: number;
  h: number;
};

const CELL_W = 100;                // on-screen width of one iso cell
const CANVAS_H = 460;              // canvas viewport height

// 4-room scale verification: living_room, kitchen (large), bedroom (medium), bathroom (small)
// All rooms use the same 2×2 footprint. Their visual size is controlled
// entirely by the per-room worldScale defined in roomIsoAssets.
const START_LAYOUT: PocPlacement[] = [
  { id: 'living', room_key: 'living_room', gx: 0, gy: 0, w: 2, h: 2 },
  { id: 'kitchen', room_key: 'kitchen',    gx: 2, gy: 0, w: 2, h: 2 },
  { id: 'bed',    room_key: 'bedroom',     gx: 0, gy: 2, w: 2, h: 2 },
  { id: 'bath',   room_key: 'bathroom',    gx: 2, gy: 2, w: 2, h: 2 },
];

export default function TwinPocScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [placements, setPlacements] = useState<PocPlacement[]>(START_LAYOUT);
  const [showGuides, setShowGuides] = useState(false);

  const bbox = useMemo(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of placements) {
      minX = Math.min(minX, p.gx);
      minY = Math.min(minY, p.gy);
      maxX = Math.max(maxX, p.gx + p.w);
      maxY = Math.max(maxY, p.gy + p.h);
    }
    if (!Number.isFinite(minX)) return { min_x: 0, min_y: 0, max_x: 0, max_y: 0 };
    return { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY };
  }, [placements]);

  const cellW = CELL_W;
  const cellH = cellW / 2;
  // Screen-space extents of the world bbox to center the canvas.
  const projMinX = isoProject(bbox.min_x, bbox.max_y, cellW).x;      // leftmost tip
  const projMaxX = isoProject(bbox.max_x, bbox.min_y, cellW).x + cellW / 2;
  const projMinY = isoProject(bbox.min_x, bbox.min_y, cellW).y;      // top tip
  const projMaxY = isoProject(bbox.max_x, bbox.max_y, cellW).y + cellH; // bottom tip

  // Origin offset to place the world at the canvas centre.
  const worldW = projMaxX - projMinX;
  const worldH = projMaxY - projMinY;
  const canvasW = 390 - 2 * spacing.md;    // preview width
  const originX = (canvasW - worldW) / 2 - projMinX;
  const originY = (CANVAS_H - worldH) / 2 - projMinY;

  const snap = (id: string, target: 'apart' | 'square' | 'row') => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPlacements(prev => {
      // Position all 4 rooms in a preset arrangement.
      const layouts: Record<string, PocPlacement[]> = {
        apart: [
          { id: 'living',  room_key: 'living_room', gx: 0, gy: 0, w: 2, h: 2 },
          { id: 'kitchen', room_key: 'kitchen',     gx: 4, gy: 0, w: 2, h: 2 },
          { id: 'bed',     room_key: 'bedroom',     gx: 0, gy: 4, w: 2, h: 2 },
          { id: 'bath',    room_key: 'bathroom',    gx: 4, gy: 4, w: 2, h: 2 },
        ],
        square: [
          { id: 'living',  room_key: 'living_room', gx: 0, gy: 0, w: 2, h: 2 },
          { id: 'kitchen', room_key: 'kitchen',     gx: 2, gy: 0, w: 2, h: 2 },
          { id: 'bed',     room_key: 'bedroom',     gx: 0, gy: 2, w: 2, h: 2 },
          { id: 'bath',    room_key: 'bathroom',    gx: 2, gy: 2, w: 2, h: 2 },
        ],
        row: [
          { id: 'living',  room_key: 'living_room', gx: 0, gy: 0, w: 2, h: 2 },
          { id: 'kitchen', room_key: 'kitchen',     gx: 2, gy: 0, w: 2, h: 2 },
          { id: 'bed',     room_key: 'bedroom',     gx: 4, gy: 0, w: 2, h: 2 },
          { id: 'bath',    room_key: 'bathroom',    gx: 6, gy: 0, w: 2, h: 2 },
        ],
      };
      return layouts[target] ?? prev;
    });
  };

  // Sort placements back-to-front so overlapping rooms render correctly.
  const sortedPlacements = useMemo(() =>
    [...placements].sort((a, b) => (a.gy + a.gx) - (b.gy + b.gx))
  , [placements]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="chevron-back" size={20} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>Twin POC</Text>
            <Text style={[typography.heading, { color: colors.onSurface }]}>Iso compositor</Text>
          </View>
          <Pressable
            onPress={() => setShowGuides(v => !v)}
            style={[styles.iconBtn, { backgroundColor: showGuides ? colors.brandPrimary : colors.surfaceSecondary, borderColor: colors.border }]}
          >
            <Ionicons name="grid-outline" size={18} color={showGuides ? colors.onBrandPrimary : colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Canvas */}
      <View style={[styles.canvas, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
        {/* Optional debug guide: outline of each room's floor diamond */}
        {showGuides && (
          <Svg width={canvasW} height={CANVAS_H} style={StyleSheet.absoluteFill} pointerEvents="none">
            {sortedPlacements.map(p => {
              const top = isoProject(p.gx, p.gy, cellW);
              const right = isoProject(p.gx + p.w, p.gy, cellW);
              const bottom = isoProject(p.gx + p.w, p.gy + p.h, cellW);
              const left = isoProject(p.gx, p.gy + p.h, cellW);
              const pts = [top, right, bottom, left].map(pt =>
                `${pt.x + originX},${pt.y + originY}`
              ).join(' L ');
              return (
                <Path
                  key={`g-${p.id}`}
                  d={`M ${pts} Z`}
                  stroke={colors.brandPrimary}
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                  fill={colors.brandPrimary + '15'}
                />
              );
            })}
          </Svg>
        )}

        {sortedPlacements.map(p => {
          const geom = isoGeometry(p.room_key);
          const rect = isoRenderRect(p, geom, cellW);
          return (
            <View
              key={p.id}
              style={{
                position: 'absolute',
                left: rect.x + originX,
                top: rect.y + originY,
                width: rect.width,
                height: rect.height,
                zIndex: Math.round(rect.z),
              }}
              pointerEvents="none"
            >
              <RNImage
                source={isoAsset(p.room_key)}
                style={{ width: '100%', height: '100%' }}
                resizeMode="stretch"
              />
            </View>
          );
        })}
      </View>

      {/* Controls */}
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={[typography.emphasized, { color: colors.onSurface, marginBottom: spacing.sm }]}>
          Prova le composizioni
        </Text>
        <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, marginBottom: spacing.md }]}>
          Il compositor deve far combaciare pavimenti e muri quando le stanze sono adiacenti.
        </Text>

        <View style={styles.row}>
          <PocButton label="4 · apart" icon="expand-outline" onPress={() => snap('', 'apart')} colors={colors} />
          <PocButton label="4 · square" icon="grid-outline" onPress={() => snap('', 'square')} colors={colors} />
          <PocButton label="4 · row" icon="reorder-four-outline" onPress={() => snap('', 'row')} colors={colors} />
        </View>

        <View style={{ height: spacing.lg }} />

        <Text style={[typography.caption, { color: colors.onSurfaceTertiary }]}>Placements attuali:</Text>
        {placements.map(p => (
          <Text key={p.id} style={[typography.caption, { color: colors.onSurface, fontFamily: 'monospace' }]}>
            · {p.id.padEnd(8)}  gx={p.gx}  gy={p.gy}  w={p.w}  h={p.h}
          </Text>
        ))}
      </ScrollView>
    </GestureHandlerRootView>
  );
}

function PocButton({ label, icon, onPress, colors }: {
  label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; colors: any;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.btn, {
        backgroundColor: colors.surfaceSecondary,
        borderColor: colors.border,
        opacity: pressed ? 0.85 : 1,
      }]}
    >
      <Ionicons name={icon} size={18} color={colors.brandPrimary} />
      <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4, textAlign: 'center' }]}>{label}</Text>
    </Pressable>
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
  canvas: {
    marginHorizontal: spacing.md,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    height: CANVAS_H,
    overflow: 'hidden',
    position: 'relative',
  },
  row: {
    flexDirection: 'row', gap: spacing.sm,
  },
  btn: {
    flex: 1, paddingVertical: spacing.md, paddingHorizontal: spacing.sm,
    borderRadius: 14, borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center', justifyContent: 'center', minHeight: 64,
  },
});
