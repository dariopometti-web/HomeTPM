// Digital Home V3 · Ghost tile shown during drag / add. Contract §9.
import React, { memo, useMemo } from "react";
import Svg, { Polygon, Circle, Line } from "react-native-svg";
import type { ScreenPos, VariantCatalogEntry } from "../domain/types";
import { gridToScreen } from "../domain/isoMath";
import type { DhTheme } from "../theme/tokens";

interface Props {
  variant: VariantCatalogEntry;
  gridX: number;
  gridY: number;
  zoom: number;
  origin: ScreenPos;
  valid: boolean;
  theme: DhTheme;
  screenSize: { width: number; height: number };
}

export const GhostTile = memo(function GhostTile({
  variant, gridX, gridY, zoom, origin, valid, theme, screenSize,
}: Props) {
  const points = useMemo(() => {
    const fl = gridToScreen(gridX,                   gridY,                   zoom, origin);
    const fr = gridToScreen(gridX + variant.cellsW,  gridY,                   zoom, origin);
    const br = gridToScreen(gridX + variant.cellsW,  gridY + variant.cellsL,  zoom, origin);
    const bl = gridToScreen(gridX,                   gridY + variant.cellsL,  zoom, origin);
    return { fl, fr, br, bl };
  }, [gridX, gridY, variant.cellsW, variant.cellsL, zoom, origin.sx, origin.sy]);

  const p = points;
  const stroke = valid ? theme.ghostValidBorder : theme.ghostInvalidBorder;
  const fill = valid ? theme.ghostValid : theme.ghostInvalid;

  return (
    <Svg
      width={screenSize.width}
      height={screenSize.height}
      style={{ position: "absolute", top: 0, left: 0 }}
      pointerEvents="none"
    >
      <Polygon
        points={`${p.fl.sx},${p.fl.sy} ${p.fr.sx},${p.fr.sy} ${p.br.sx},${p.br.sy} ${p.bl.sx},${p.bl.sy}`}
        fill={fill}
        stroke={stroke}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {/* dashed cell subdivisions for multi-cell footprints */}
      {variant.cellsW > 1 && Array.from({ length: variant.cellsW - 1 }).map((_, i) => {
        const gx = gridX + (i + 1);
        const a = gridToScreen(gx, gridY, zoom, origin);
        const b = gridToScreen(gx, gridY + variant.cellsL, zoom, origin);
        return <Line key={`w${i}`} x1={a.sx} y1={a.sy} x2={b.sx} y2={b.sy} stroke={stroke} strokeWidth={1} strokeDasharray="4 4" opacity={0.6} />;
      })}
      {variant.cellsL > 1 && Array.from({ length: variant.cellsL - 1 }).map((_, i) => {
        const gy = gridY + (i + 1);
        const a = gridToScreen(gridX, gy, zoom, origin);
        const b = gridToScreen(gridX + variant.cellsW, gy, zoom, origin);
        return <Line key={`l${i}`} x1={a.sx} y1={a.sy} x2={b.sx} y2={b.sy} stroke={stroke} strokeWidth={1} strokeDasharray="4 4" opacity={0.6} />;
      })}
      {/* corner dots */}
      {[p.fl, p.fr, p.br, p.bl].map((pt, i) => (
        <Circle key={i} cx={pt.sx} cy={pt.sy} r={4} fill={stroke} />
      ))}
    </Svg>
  );
});
