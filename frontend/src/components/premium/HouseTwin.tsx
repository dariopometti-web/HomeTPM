import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { Room, translateRoomName } from '@/src/api';
import { roomAsset } from '@/src/assets/roomAssets';

// -----------------------------------------------------------------------
// HouseTwin — the interactive 2.5D diorama that lives at the top of Home.
//
// Design intent: it must NOT feel like a grid of 8 miniature thumbnails.
// The rooms are arranged on a single warm-ivory "base plate" so the
// composition reads as one small house viewed from above. A subtle drop
// shadow under the plate + gentle radial glow behind sells the diorama.
//
// Rendering:
//   • Up to 6 rooms auto-fit on the plate at once (2 rows of 3).
//   • 7+ rooms fall back to horizontal-scroll — but rooms remain visually
//     grouped (single continuous plate scrolls with them).
//   • Each room is a raster tile with a Pressable hitbox on top for tap.
//   • Status is a small StatusDot at top-right of each tile:
//        green  = all good
//        amber  = upcoming task (within 24h) OR low consumables
//        red    = at least one overdue task
//        muted  = no tasks configured
//   • Selected/highlighted state adds a soft brand-tinted ring.
//
// Interaction:
//   • onPressRoom(roomId) fires with haptic selection.
//   • No pan/zoom in v1 — planned for the future editor iteration.
// -----------------------------------------------------------------------

export type RoomStatus = 'good' | 'upcoming' | 'overdue' | 'muted';

type Props = {
  rooms: Room[];
  statusById?: Record<string, RoomStatus>;
  onPressRoom?: (roomId: string) => void;
  testID?: string;
};

const STATUS_COLOR: Record<RoomStatus, string> = {
  good:     '#248A59',
  upcoming: '#D97A16',
  overdue:  '#C53030',
  muted:    '#9CA3AF',
};

export default function HouseTwin({ rooms, statusById, onPressRoom, testID }: Props) {
  const { colors } = useTheme();

  // We want a maximum of 6 rooms visible in the "fit" layout (2×3). If the
  // user has more, we still lay them out on the same plate horizontally
  // but scroll — never break into a separate grid.
  const canFit = rooms.length <= 6;

  const gridCols = useMemo(() => {
    if (rooms.length <= 2) return rooms.length;      // 1 or 2 in a single row
    if (rooms.length <= 4) return 2;                 // 2×2
    return 3;                                        // 2×3 or scroll
  }, [rooms.length]);

  const tileSize = canFit
    ? (gridCols === 3 ? 96 : gridCols === 2 ? 132 : 168)
    : 108;

  if (rooms.length === 0) {
    return (
      <View style={[styles.emptyPlate, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
        <Ionicons name="home-outline" size={28} color={colors.onSurfaceTertiary} />
        <Text style={[typography.bodySoft, { color: colors.onSurfaceTertiary, marginTop: 6 }]}>
          No rooms yet
        </Text>
      </View>
    );
  }

  const renderTile = (r: Room) => {
    const status = statusById?.[r.id] ?? 'good';
    const dot = STATUS_COLOR[status];
    return (
      <Pressable
        key={r.id}
        testID={testID ? `${testID}-${r.id}` : `twin-${r.id}`}
        onPress={() => { Haptics.selectionAsync(); onPressRoom?.(r.id); }}
        style={[styles.tile, { width: tileSize, height: tileSize }]}
      >
        <Image
          source={roomAsset(r.key, 'micro')}
          style={{ width: '100%', height: '100%' }}
          contentFit="contain"
          transition={220}
        />
        {/* Status dot with soft ring — always visible for context */}
        <View style={styles.dotWrap} pointerEvents="none">
          <View style={[styles.dotHalo, { backgroundColor: dot + '33' }]} />
          <View style={[styles.dot, { backgroundColor: dot, borderColor: colors.surface }]} />
        </View>
        {/* Room name pill on hover-tap — appears under the tile */}
        <View style={styles.namePill} pointerEvents="none">
          <Text style={[styles.nameText, { color: colors.onSurface }]} numberOfLines={1}>
            {translateRoomName(r)}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <Animated.View entering={FadeIn.duration(360)} testID={testID}>
      {/* Diorama plate — warm ivory oval that visually unifies the tiles */}
      <View style={[styles.plate, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
        {/* Ambient radial glow under the house — sells the diorama */}
        <View pointerEvents="none" style={[styles.glow, { backgroundColor: colors.brandPrimary + '10' }]} />

        {canFit ? (
          <View style={styles.gridWrap}>
            {rooms.map(renderTile)}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.scrollRow}
          >
            {rooms.map(renderTile)}
          </ScrollView>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  plate: {
    borderRadius: 32,
    paddingVertical: 24,
    paddingHorizontal: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
    // Two-layer shadow so the plate feels lifted from the ivory background.
    shadowColor: '#14281A',
    shadowOpacity: 0.06,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  },
  glow: {
    position: 'absolute',
    top: -60, left: '15%', right: '15%',
    height: 320,
    borderRadius: 300,
    opacity: 0.7,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  scrollRow: {
    gap: 12,
    paddingHorizontal: 4,
    alignItems: 'flex-end',
  },
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  dotWrap: {
    position: 'absolute', top: 4, right: 6,
    width: 16, height: 16, alignItems: 'center', justifyContent: 'center',
  },
  dotHalo: {
    position: 'absolute',
    width: 16, height: 16, borderRadius: 8,
  },
  dot: {
    width: 8, height: 8, borderRadius: 4,
    borderWidth: 1.5,
  },
  namePill: {
    position: 'absolute',
    bottom: -18,
    paddingHorizontal: 8,
  },
  nameText: {
    fontSize: 11, fontWeight: '700', letterSpacing: 0.2,
  },
  emptyPlate: {
    borderRadius: 32,
    paddingVertical: 40,
    paddingHorizontal: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
