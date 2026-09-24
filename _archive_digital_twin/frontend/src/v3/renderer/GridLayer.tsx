// Digital Home V3 · Iso grid layer (SVG). Adaptive intensity for Overview vs Edit.
import React, { memo, useMemo } from "react";
import Svg, { Line } from "react-native-svg";
import { CELL_PX_AT_ZOOM_1, ISO_COS30, ISO_SIN30 } from "../domain/isoMath";
import type { DhTheme } from "../theme/tokens";

interface Props {
  width: number;
  height: number;
  camX: number;
  camY: number;
  zoom: number;
  theme: DhTheme;
  mode: "overview" | "edit";
}

/**
 * Renders an iso 30° grid inside a viewport of (width, height). Origin (world 0,0)
 * is at (width/2 + camX, height/2 + camY). We draw slanted lines along the two iso
 * axes. In "overview" the grid fades further to reduce visual noise.
 */
export const GridLayer = memo(function GridLayer({ width, height, camX, camY, zoom, theme, mode }: Props) {
  const cell = CELL_PX_AT_ZOOM_1 * zoom;
  const dxAxis = cell * ISO_COS30;
  const dyAxis = cell * ISO_SIN30;

  const originX = width / 2 + camX;
  const originY = height / 2 + camY;

  const opacityBoost = mode === "overview" ? theme.gridOverviewOpacity : 1;

  const { lines, majorLines } = useMemo(() => {
    // Compute integer grid range visible.
    // For each grid line at world Y = k (constant), we draw a segment along +X axis.
    // Screen X: originX + (gx - k) * dxAxis; Screen Y: originY + (gx + k) * dyAxis
    const gxRange = Math.ceil(width / dxAxis) + 4;
    const gyRange = Math.ceil(height / dyAxis) + 4;

    // Compute the visible range of gx, gy based on camera. Approximate:
    const cx = -camX / dxAxis;
    const cy = camY / dyAxis;
    const gxMin = Math.floor(cx - gxRange);
    const gxMax = Math.ceil(cx + gxRange);
    const gyMin = Math.floor(cy - gyRange);
    const gyMax = Math.ceil(cy + gyRange);

    const lines: Array<[number, number, number, number, boolean]> = [];

    for (let k = gyMin; k <= gyMax; k++) {
      const startX = gxMin;
      const endX = gxMax;
      const sx1 = originX + (startX - k) * dxAxis;
      const sy1 = originY - (startX + k) * dyAxis;
      const sx2 = originX + (endX - k) * dxAxis;
      const sy2 = originY - (endX + k) * dyAxis;
      lines.push([sx1, sy1, sx2, sy2, k % 5 === 0]);
    }
    for (let k = gxMin; k <= gxMax; k++) {
      const startY = gyMin;
      const endY = gyMax;
      const sx1 = originX + (k - startY) * dxAxis;
      const sy1 = originY - (k + startY) * dyAxis;
      const sx2 = originX + (k - endY) * dxAxis;
      const sy2 = originY - (k + endY) * dyAxis;
      lines.push([sx1, sy1, sx2, sy2, k % 5 === 0]);
    }
    return {
      lines: lines.filter(l => !l[4]),
      majorLines: lines.filter(l => l[4]),
    };
  }, [width, height, camX, camY, zoom]);

  return (
    <Svg width={width} height={height} pointerEvents="none">
      {lines.map((l, i) => (
        <Line
          key={`m${i}`}
          x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]}
          stroke={theme.gridSecondary}
          strokeWidth={1}
          opacity={opacityBoost}
        />
      ))}
      {majorLines.map((l, i) => (
        <Line
          key={`M${i}`}
          x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]}
          stroke={theme.gridPrimary}
          strokeWidth={1}
          opacity={opacityBoost}
        />
      ))}
    </Svg>
  );
});
