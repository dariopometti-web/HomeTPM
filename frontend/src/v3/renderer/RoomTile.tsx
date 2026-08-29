// Digital Home V3 · RoomTile
// Contract §4: aligns floorCornersPx → target grid positions via scale+translate.
// Assets are ISO 30° natively → no rotation. Transform = { scale, tx, ty } only.

import React, { memo, useMemo } from "react";
import { StyleSheet, View, Text, Platform, Pressable } from "react-native";
import { Image } from "expo-image";
import Animated, { useAnimatedStyle, withSpring, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Polygon } from "react-native-svg";

import type { HybridRoom, ScreenPos, VariantCatalogEntry } from "../domain/types";
import { computeTileTransform, gridToScreen } from "../domain/isoMath";
import type { DhTheme } from "../theme/tokens";
import { dhMotion } from "../theme/tokens";

interface Props {
  room: HybridRoom;
  variant: VariantCatalogEntry;
  origin: ScreenPos;
  zoom: number;
  selected: boolean;
  mode: "overview" | "edit";
  dragging?: boolean;
  theme: DhTheme;
  onTap?: () => void;
}

export const RoomTile = memo(function RoomTile({
  room, variant, origin, zoom, selected, mode, dragging, theme, onTap,
}: Props) {
  const nativeW = variant.meta.nativePixel.width;
  const nativeH = variant.meta.nativePixel.height;

  // Compute affine (scale, tx, ty).
  const { scale, tx, ty, corners } = useMemo(() => {
    const frontLeftG = { gx: room.gridX,                     gy: room.gridY };
    const frontRightG = { gx: room.gridX + variant.cellsW,   gy: room.gridY };
    const backRightG = { gx: room.gridX + variant.cellsW,    gy: room.gridY + variant.cellsL };
    const backLeftG = { gx: room.gridX,                      gy: room.gridY + variant.cellsL };

    const flS = gridToScreen(frontLeftG.gx, frontLeftG.gy, zoom, origin);
    const frS = gridToScreen(frontRightG.gx, frontRightG.gy, zoom, origin);
    const brS = gridToScreen(backRightG.gx, backRightG.gy, zoom, origin);
    const blS = gridToScreen(backLeftG.gx, backLeftG.gy, zoom, origin);

    const t = computeTileTransform(variant, { frontLeft: flS, frontRight: frS });
    return {
      scale: t.scale,
      tx: t.tx,
      ty: t.ty,
      corners: {
        frontLeft: flS, frontRight: frS, backRight: brS, backLeft: blS,
      },
    };
  }, [room.gridX, room.gridY, variant, zoom, origin.sx, origin.sy]);

  // Lift animation on drag / select
  const lift = useSharedValue(0);
  React.useEffect(() => {
    lift.value = withTiming(dragging ? 1 : selected ? 0.5 : 0, { duration: dhMotion.quick });
  }, [dragging, selected]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -lift.value * 6 },
    ],
    opacity: dragging ? 0.94 : 1,
  }));

  // Selection glow: soft polygon under the tile matching the floor rhombus.
  const glowPolygon = useMemo(() => {
    const c = corners;
    return `${c.frontLeft.sx},${c.frontLeft.sy} ${c.frontRight.sx},${c.frontRight.sy} ${c.backRight.sx},${c.backRight.sy} ${c.backLeft.sx},${c.backLeft.sy}`;
  }, [corners]);

  const glowBox = useMemo(() => {
    const c = corners;
    const xs = [c.frontLeft.sx, c.frontRight.sx, c.backRight.sx, c.backLeft.sx];
    const ys = [c.frontLeft.sy, c.frontRight.sy, c.backRight.sy, c.backLeft.sy];
    return {
      left: Math.min(...xs) - 12,
      top: Math.min(...ys) - 12,
      width: Math.max(...xs) - Math.min(...xs) + 24,
      height: Math.max(...ys) - Math.min(...ys) + 24,
    };
  }, [corners]);

  return (
    <>
      {selected && (
        <View style={[glowBox, styles.selectionBox]} pointerEvents="none">
          <Svg width={glowBox.width} height={glowBox.height}>
            <Polygon
              points={glowPolygon.split(" ").map(p => {
                const [x, y] = p.split(",").map(Number);
                return `${x - glowBox.left},${y - glowBox.top}`;
              }).join(" ")}
              fill={theme.selectionGlow}
              stroke={theme.selectionOutline}
              strokeWidth={2}
            />
          </Svg>
        </View>
      )}
      <Animated.View
        style={[
          {
            position: "absolute",
            left: tx,
            top: ty,
            width: nativeW * scale,
            height: nativeH * scale,
          },
          containerStyle,
        ]}
        pointerEvents="box-none"
      >
        {/* NEVER apply tint / opacity / filter to the master asset. Contract §12. */}
        <Image
          source={variant.runtimeAsset}
          style={{ width: "100%", height: "100%" }}
          contentFit="fill"
          cachePolicy="memory-disk"
          allowDownscaling={false}
          transition={0}
        />
        {onTap && (
          <Pressable
            testID={`tile-${room.id}`}
            onPress={onTap}
            style={StyleSheet.absoluteFill}
          />
        )}
      </Animated.View>
    </>
  );
});

const styles = StyleSheet.create({
  selectionBox: {
    position: "absolute",
    zIndex: -1,
  },
});
