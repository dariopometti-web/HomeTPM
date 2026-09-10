// Digital Home V3 · RoomTile — canonical floor polygon renderer.
//
// The floor polygon is the SOURCE OF TRUTH for the geometry of a room.
// It is derived exclusively from grid coordinates and the logical
// footprint (cellsW × cellsL) — NEVER from the master image pixel size.
//
// Rendering strategy:
//   1. ALWAYS: draw the canonical floor polygon (SVG) from the grid
//      coordinates. Two rooms sharing a grid edge will have their
//      floor corners coincide pixel-exact. THIS is what makes the
//      overview compose as a single architectural plan.
//   2. IF the master asset passes canonical geometric validation
//      (`assetGeometryValid: true`), overlay the asset PNG on top,
//      scaled so its own `floorCornersPx` line up with the polygon.
//   3. IF the asset fails validation (which is the current state of
//      the 15-variant production catalog — all fail the ≤6px
//      tolerance) we DELIBERATELY do NOT force a perspective warp on
//      the image, because that produces a worse result than the
//      canonical polygon alone. Instead we render a premium floor
//      polygon with a subtle top-edge shadow and a room label. This
//      is the honest "canonical + label" mode that keeps the plan
//      geometrically correct until the asset catalog is regenerated.

import React, { memo, useMemo } from "react";
import { StyleSheet, View, Text, Pressable } from "react-native";
import { Image } from "expo-image";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Polygon, Line } from "react-native-svg";

import type { HybridRoom, ScreenPos, VariantCatalogEntry } from "../domain/types";
import { gridToScreen } from "../domain/isoMath";
import { validateVariant } from "../domain/validateAssets";
import { hasProcAsset, ProcRoomAsset } from "../assets/procAssets";
import { canonicalFor } from "../assets/canonicalMeta";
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
  screenSize: { width: number; height: number };
  debug?: boolean;
  onTap?: () => void;
}

export const RoomTile = memo(function RoomTile({
  room, variant, origin, zoom, selected, mode, dragging, theme, screenSize, debug, onTap,
}: Props) {
  // Safety guard: never crash on an orphan variant. The store hydrator
  // filters these out, but a race between hot-reload of catalog.ts and
  // store hydration can still expose the mismatch briefly.
  if (!variant || !variant.meta || !variant.meta.floorCornersPx) {
    return null;
  }
  const { targetFL, targetFR, targetBR, targetBL } = useMemo(() => ({
    targetFL: gridToScreen(room.gridX,                    room.gridY,                    zoom, origin),
    targetFR: gridToScreen(room.gridX + variant.cellsW,   room.gridY,                    zoom, origin),
    targetBR: gridToScreen(room.gridX + variant.cellsW,   room.gridY + variant.cellsL,   zoom, origin),
    targetBL: gridToScreen(room.gridX,                    room.gridY + variant.cellsL,   zoom, origin),
  }), [room.gridX, room.gridY, variant.cellsW, variant.cellsL, zoom, origin.sx, origin.sy]);

  const polyPoints = `${targetFL.sx},${targetFL.sy} ${targetFR.sx},${targetFR.sy} ${targetBR.sx},${targetBR.sy} ${targetBL.sx},${targetBL.sy}`;
  const centroid = {
    sx: (targetFL.sx + targetFR.sx + targetBR.sx + targetBL.sx) / 4,
    sy: (targetFL.sy + targetFR.sy + targetBR.sy + targetBL.sy) / 4,
  };

  // Validation happens once per variant — memoized module-side effectively
  // via `useMemo` on the (stable) variant reference. After hybrid v2 all
  // 15 variants ship a valid master (canonical floor + Gemini interior),
  // so `useMaster` is TRUE for the production catalog. Procedural SVG
  // stays as a technical fallback for any variant whose master fails
  // validation at runtime (e.g. corrupted webp download).
  const validation = useMemo(() => validateVariant(variant), [variant]);
  const useMaster = validation.valid;
  const proc = !useMaster && hasProcAsset(variant.id);

  // Procedural asset render target: sized to the canonical canvas at
  // the effective on-screen scale (derived from the same cell size
  // used for the floor polygon).
  const procTarget = useMemo(() => {
    if (!proc) return null;
    const canon = canonicalFor(variant.cellsW, variant.cellsL);
    const [flX, flY] = canon.floorCorners.frontLeft;
    // Scale: screen distance across cellsW cells (via targetFR - targetFL)
    // divided by the same distance in canonical canvas pixels.
    const [frCanX] = canon.floorCorners.frontRight;
    const scale = (targetFR.sx - targetFL.sx) / (frCanX - flX);
    return {
      w: canon.canvasW * scale,
      h: canon.canvasH * scale,
      tx: targetFL.sx - flX * scale,
      ty: targetFL.sy - flY * scale,
    };
  }, [proc, variant.cellsW, variant.cellsL, variant.id, targetFL.sx, targetFL.sy, targetFR.sx]);

  // Lift animation on drag / select
  const lift = useSharedValue(0);
  React.useEffect(() => {
    lift.value = withTiming(dragging ? 1 : selected ? 0.5 : 0, { duration: dhMotion.quick });
  }, [dragging, selected]);
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -lift.value * 6 }],
    opacity: dragging ? 0.94 : 1,
  }));

  // Master-image transform (only used when validation passes).
  const masterXform = useMemo(() => {
    const fl = variant.meta.floorCornersPx.find(c => c.role === "frontLeft")!;
    const fr = variant.meta.floorCornersPx.find(c => c.role === "frontRight")!;
    const scale = (targetFR.sx - targetFL.sx) / (fr.x - fl.x);
    return {
      scale,
      tx: targetFL.sx - fl.x * scale,
      ty: targetFL.sy - fl.y * scale,
      w: variant.meta.nativePixel.width  * scale,
      h: variant.meta.nativePixel.height * scale,
    };
  }, [variant, targetFL.sx, targetFL.sy, targetFR.sx]);

  const floorFill = variant.kind === "outdoor" ? theme.outdoorFloor : theme.indoorFloor;
  const backEdgeShadow = "rgba(20, 18, 14, 0.10)";

  return (
    <>
      {selected && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Svg width={screenSize.width} height={screenSize.height}>
            <Polygon points={polyPoints} fill={theme.selectionGlow} stroke={theme.selectionOutline} strokeWidth={2} />
          </Svg>
        </View>
      )}

      {/* Canonical floor polygon — SVG-drawn, deterministic from grid.
          RENDERED ONLY when the master PNG is NOT available (fallback),
          because our hybrid PNG already ships the canonical floor
          baked in (0-px error). Drawing both would create visible
          double-floor / offset artefacts. */}
      <Animated.View style={[StyleSheet.absoluteFill, liftStyle]} pointerEvents="box-none">
        {!useMaster && (
          <Svg width={screenSize.width} height={screenSize.height}>
            <Polygon
              points={polyPoints}
              fill={floorFill}
              stroke={debug ? "#DC3C3C" : selected ? theme.selectionOutline : "rgba(0,0,0,0.14)"}
              strokeWidth={debug ? 1.5 : 1}
            />
            <Line x1={targetBL.sx} y1={targetBL.sy} x2={targetBR.sx} y2={targetBR.sy} stroke={backEdgeShadow} strokeWidth={3} />
          </Svg>
        )}

        {/* Debug-only floor outline on top of the master image (helps see
            the logical footprint during collision debugging). */}
        {useMaster && debug && (
          <Svg width={screenSize.width} height={screenSize.height} pointerEvents="none">
            <Polygon
              points={polyPoints}
              fill="transparent"
              stroke="#DC3C3C"
              strokeWidth={1.5}
              strokeDasharray="4,3"
            />
          </Svg>
        )}

        {/* Master image overlay — ONLY when the asset passes validation.
            Positioned so its own floor rhombus lines up with our target. */}
        {useMaster && (
          <View style={{
            position: "absolute",
            left: masterXform.tx,
            top:  masterXform.ty,
            width: masterXform.w,
            height: masterXform.h,
          }} pointerEvents="box-none">
            <Image
              source={variant.runtimeAsset}
              style={{ width: "100%", height: "100%" }}
              contentFit="fill"
              cachePolicy="memory-disk"
              allowDownscaling={true}
              transition={0}
            />
          </View>
        )}

        {/* Procedural SVG asset — canonical by construction.
            Rendered on top of the floor polygon; provides the full
            interior detail (furniture, plants, rug, deck lines, etc.). */}
        {proc && procTarget && (
          <View style={{
            position: "absolute",
            left: procTarget.tx,
            top:  procTarget.ty,
            width: procTarget.w,
            height: procTarget.h,
          }} pointerEvents="box-none">
            <ProcRoomAsset
              variantId={variant.id}
              cellsW={variant.cellsW}
              cellsL={variant.cellsL}
              width={procTarget.w}
              height={procTarget.h}
            />
          </View>
        )}

        {/* Room name label — visible in Overview when we cannot use the
            master (asset non-conform) and no procedural asset exists. */}
        {!useMaster && !proc && (
          <View style={{
            position: "absolute",
            left: centroid.sx - 60,
            top:  centroid.sy - 12,
            width: 120,
            alignItems: "center",
            justifyContent: "center",
          }} pointerEvents="none">
            <Text
              numberOfLines={1}
              style={{
                fontSize: Math.max(9, 11 * zoom),
                color: theme.textPrimary,
                fontWeight: "600",
                letterSpacing: 0.2,
                textShadowColor: "rgba(255,255,255,0.6)",
                textShadowOffset: { width: 0, height: 1 },
                textShadowRadius: 1,
              }}
            >
              {variant.displayName}
            </Text>
            <Text
              style={{
                fontSize: Math.max(8, 9 * zoom),
                color: theme.textMuted,
                marginTop: 2,
              }}
            >
              {variant.cellsW * 2}×{variant.cellsL * 2} m
            </Text>
          </View>
        )}

        {/* Tap target — invisible pressable covering the polygon bbox. */}
        {onTap && (
          <Pressable
            testID={`tile-${room.id}`}
            onPress={onTap}
            style={{
              position: "absolute",
              left: Math.min(targetFL.sx, targetFR.sx, targetBR.sx, targetBL.sx),
              top:  Math.min(targetFL.sy, targetFR.sy, targetBR.sy, targetBL.sy),
              width:  Math.max(targetFL.sx, targetFR.sx, targetBR.sx, targetBL.sx) - Math.min(targetFL.sx, targetFR.sx, targetBR.sx, targetBL.sx),
              height: Math.max(targetFL.sy, targetFR.sy, targetBR.sy, targetBL.sy) - Math.min(targetFL.sy, targetFR.sy, targetBR.sy, targetBL.sy),
            }}
          />
        )}
      </Animated.View>
    </>
  );
});
