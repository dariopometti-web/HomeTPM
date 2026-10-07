/**
 * IsometricHouse — static SVG prototype for the Home Hero redesign.
 * (polish v12 design exploration, Oct 2026)
 *
 * Pure SVG, iso 30°/30° projection. Mint HomeTPM brand, barely-there
 * fills, thin edges. Three visual modes:
 *   - 'wireframe'  : edges only, no face fills (Variante C target).
 *   - 'glass'      : faint face fills + edges (Variante A target).
 *   - 'glass-glow' : glass + subtle inner glow via gradient (Variante B).
 *
 * NO animations. NO heavy 3D stack. NO new deps.
 */
import React, { useMemo } from 'react';
import Svg, {
  Polygon,
  Polyline,
  Line,
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Stop,
  RadialGradient,
} from 'react-native-svg';

export type HouseMode = 'wireframe' | 'glass' | 'glass-glow';

type Props = {
  size: number;
  color: string;
  mode?: HouseMode;
  strokeOpacity?: number;
  fillOpacity?: number;
};

export default function IsometricHouse({
  size,
  color,
  mode = 'glass',
  strokeOpacity = 0.72,
  fillOpacity = 0.08,
}: Props) {
  const geo = useMemo(() => {
    const W = size * 0.52;
    const D = size * 0.42;
    const H = size * 0.26;
    const R = size * 0.17;
    const cos30 = Math.cos(Math.PI / 6);
    const sin30 = 0.5;
    const proj = (x: number, y: number, z: number) => ({
      sx: (x - z) * cos30,
      sy: (x + z) * sin30 - y,
    });

    const B0 = proj(0, 0, 0);
    const B1 = proj(W, 0, 0);
    const B2 = proj(W, 0, D);
    const B3 = proj(0, 0, D);
    const T0 = proj(0, H, 0);
    const T1 = proj(W, H, 0);
    const T2 = proj(W, H, D);
    const T3 = proj(0, H, D);
    const Rf = proj(0, H + R, D / 2);
    const Rb = proj(W, H + R, D / 2);

    const all = [B0, B1, B2, B3, T0, T1, T2, T3, Rf, Rb];
    const minX = Math.min(...all.map(p => p.sx));
    const maxX = Math.max(...all.map(p => p.sx));
    const minY = Math.min(...all.map(p => p.sy));
    const maxY = Math.max(...all.map(p => p.sy));
    const cx = size / 2 - (minX + maxX) / 2;
    const cy = size / 2 - (minY + maxY) / 2;

    const pt = (p: { sx: number; sy: number }) => [p.sx + cx, p.sy + cy] as const;
    const str = (p: { sx: number; sy: number }) => {
      const [a, b] = pt(p);
      return `${a},${b}`;
    };

    // Window on front wall (iso-space square, projected)
    const windowFront = (() => {
      const wx = W * 0.6;
      const wy = H * 0.4;
      const ww = W * 0.22;
      const wh = H * 0.42;
      const p = (x: number, y: number) => proj(x, y, 0);
      return [p(wx, wy), p(wx + ww, wy), p(wx + ww, wy + wh), p(wx, wy + wh)];
    })();

    const doorFront = (() => {
      const dx = W * 0.18;
      const dy = 0;
      const dw = W * 0.18;
      const dh = H * 0.6;
      const p = (x: number, y: number) => proj(x, y, 0);
      return [p(dx, dy), p(dx + dw, dy), p(dx + dw, dy + dh), p(dx, dy + dh)];
    })();

    return {
      B0, B1, B2, B3, T0, T1, T2, T3, Rf, Rb,
      str, pt, windowFront, doorFront, W, H, D, R,
    };
  }, [size]);

  const {
    B0, B1, B2, B3, T0, T1, T2, T3, Rf, Rb,
    str, pt, windowFront, doorFront,
  } = geo;

  const facesVisible = mode !== 'wireframe';
  const gradId = `house-grad-${size.toFixed(0)}-${mode}`;
  const glowId = `house-glow-${size.toFixed(0)}-${mode}`;

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Defs>
        <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={fillOpacity * 1.6} />
          <Stop offset="1" stopColor={color} stopOpacity={fillOpacity * 0.4} />
        </SvgLinearGradient>
        <RadialGradient id={glowId} cx="50%" cy="55%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={0.22} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>

      {mode === 'glass-glow' && (
        <Circle cx={size / 2} cy={size / 2} r={size * 0.44} fill={`url(#${glowId})`} />
      )}

      {/* Ground plate — very faint */}
      <Polygon
        points={[str(B0), str(B1), str(B2), str(B3)].join(' ')}
        fill={color}
        fillOpacity={0.05}
        stroke={color}
        strokeOpacity={strokeOpacity * 0.42}
        strokeWidth={0.8}
      />

      {/* Hidden back edges — dashed suggests depth without clutter */}
      <Polyline
        points={[str(B3), str(T3), str(T0)].join(' ')}
        fill="none"
        stroke={color}
        strokeOpacity={strokeOpacity * 0.22}
        strokeWidth={0.7}
        strokeDasharray="2 3"
      />
      <Polyline
        points={[str(T3), str(T2)].join(' ')}
        fill="none"
        stroke={color}
        strokeOpacity={strokeOpacity * 0.22}
        strokeWidth={0.7}
        strokeDasharray="2 3"
      />

      {/* Front wall */}
      <Polygon
        points={[str(B0), str(B1), str(T1), str(T0)].join(' ')}
        fill={facesVisible ? `url(#${gradId})` : 'none'}
        stroke={color}
        strokeOpacity={strokeOpacity}
        strokeWidth={1.3}
        strokeLinejoin="round"
      />

      {/* Right wall (darker) */}
      <Polygon
        points={[str(B1), str(B2), str(T2), str(T1)].join(' ')}
        fill={facesVisible ? color : 'none'}
        fillOpacity={facesVisible ? fillOpacity * 0.5 : 0}
        stroke={color}
        strokeOpacity={strokeOpacity * 0.85}
        strokeWidth={1.1}
        strokeLinejoin="round"
      />

      {/* Roof front plane */}
      <Polygon
        points={[str(T0), str(T1), str(Rb), str(Rf)].join(' ')}
        fill={facesVisible ? color : 'none'}
        fillOpacity={facesVisible ? fillOpacity * 1.2 : 0}
        stroke={color}
        strokeOpacity={strokeOpacity}
        strokeWidth={1.3}
        strokeLinejoin="round"
      />
      {/* Roof right plane */}
      <Polygon
        points={[str(T1), str(T2), str(Rb)].join(' ')}
        fill={facesVisible ? color : 'none'}
        fillOpacity={facesVisible ? fillOpacity * 0.65 : 0}
        stroke={color}
        strokeOpacity={strokeOpacity * 0.9}
        strokeWidth={1.1}
        strokeLinejoin="round"
      />

      {/* Door */}
      <Polygon
        points={doorFront.map(p => str(p)).join(' ')}
        fill={color}
        fillOpacity={facesVisible ? 0.18 : 0}
        stroke={color}
        strokeOpacity={strokeOpacity * 0.95}
        strokeWidth={1}
      />
      {/* Window */}
      <Polygon
        points={windowFront.map(p => str(p)).join(' ')}
        fill={color}
        fillOpacity={facesVisible ? 0.22 : 0}
        stroke={color}
        strokeOpacity={strokeOpacity * 0.9}
        strokeWidth={1}
      />
      {/* Window mullions */}
      {(() => {
        const [a, b, c, d] = windowFront;
        const [a0, a1] = pt(a);
        const [b0, b1] = pt(b);
        const [c0, c1] = pt(c);
        const [d0, d1] = pt(d);
        return (
          <>
            <Line
              x1={(a0 + d0) / 2} y1={(a1 + d1) / 2}
              x2={(b0 + c0) / 2} y2={(b1 + c1) / 2}
              stroke={color} strokeOpacity={strokeOpacity * 0.6} strokeWidth={0.8}
            />
            <Line
              x1={(a0 + b0) / 2} y1={(a1 + b1) / 2}
              x2={(d0 + c0) / 2} y2={(d1 + c1) / 2}
              stroke={color} strokeOpacity={strokeOpacity * 0.6} strokeWidth={0.8}
            />
          </>
        );
      })()}

      {/* Ridge */}
      <Line
        x1={pt(Rf)[0]} y1={pt(Rf)[1]} x2={pt(Rb)[0]} y2={pt(Rb)[1]}
        stroke={color} strokeOpacity={strokeOpacity} strokeWidth={1.4}
      />
    </Svg>
  );
}
