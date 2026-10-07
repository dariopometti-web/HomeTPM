/**
 * HolographicHouse — architectural isometric SVG house (polish v12 D).
 *
 * Design goals vs. the earlier IsometricHouse prototype:
 *   - Multi-floor body (floor-line divides upper/lower walls)
 *   - Gable roof clearly visible on the right side
 *   - Chimney for architectural silhouette
 *   - 3 front windows upper + 2 front windows lower + 1 door
 *   - 2 side windows upper + 1 side window lower
 *   - Edge weights differ: primary silhouette 1.3-1.5px, inner lines 0.6-0.8px
 *   - Door accent glow (mint)
 *   - Vertical depth gradient on front wall for volume cue
 *   - Faint radial underglow (ambient hologram)
 *   - Dashed hidden-edge hint (back + left walls) without visual noise
 *
 * Pure react-native-svg, iso 30°/30° projection. No new deps.
 */
import React, { useMemo } from 'react';
import Svg, {
  Polygon, Polyline, Line, Circle, Rect,
  Defs, LinearGradient as SvgLinearGradient, Stop, RadialGradient, G,
} from 'react-native-svg';

type Props = {
  size: number;
  color: string;
  strokeOpacity?: number;
  fillOpacity?: number;
  glow?: boolean;
};

export default function HolographicHouse({
  size,
  color,
  strokeOpacity = 0.78,
  fillOpacity = 0.08,
  glow = true,
}: Props) {
  const geo = useMemo(() => {
    // Body dimensions — slightly taller + narrower than iso cube so the
    // house reads as a RESIDENTIAL building, not a crate.
    const W = size * 0.46;
    const D = size * 0.38;
    const H = size * 0.32;    // body = two floors
    const Hmid = H * 0.5;     // floor-line
    const R = size * 0.19;    // roof peak above wall-top

    const cos30 = Math.cos(Math.PI / 6);
    const sin30 = 0.5;
    const proj = (x: number, y: number, z: number) => ({
      sx: (x - z) * cos30,
      sy: (x + z) * sin30 - y,
    });

    // Base & top corners of the body
    const B0 = proj(0, 0, 0);
    const B1 = proj(W, 0, 0);
    const B2 = proj(W, 0, D);
    const B3 = proj(0, 0, D);
    const T0 = proj(0, H, 0);
    const T1 = proj(W, H, 0);
    const T2 = proj(W, H, D);
    const T3 = proj(0, H, D);
    // Floor-line (y=Hmid)
    const F0 = proj(0, Hmid, 0);
    const F1 = proj(W, Hmid, 0);
    const F2 = proj(W, Hmid, D);
    // Roof ridge (y=H+R, running along x)
    const Rf = proj(0, H + R, D / 2);
    const Rb = proj(W, H + R, D / 2);
    // Chimney (small box on top of roof, 70% along x)
    const chX0 = W * 0.68;
    const chX1 = W * 0.78;
    const chZ0 = D * 0.25;
    const chZ1 = D * 0.42;
    const chY = H + R * 0.65;
    const chTop = chY + size * 0.08;
    const C0 = proj(chX0, chY, chZ0);
    const C1 = proj(chX1, chY, chZ0);
    const C2 = proj(chX1, chY, chZ1);
    const C0t = proj(chX0, chTop, chZ0);
    const C1t = proj(chX1, chTop, chZ0);
    const C2t = proj(chX1, chTop, chZ1);
    const C3t = proj(chX0, chTop, chZ1);

    // Bounding box of visible points to center
    const all = [B0, B1, B2, B3, T0, T1, T2, T3, Rf, Rb, C1t, C2t];
    const minX = Math.min(...all.map(p => p.sx));
    const maxX = Math.max(...all.map(p => p.sx));
    const minY = Math.min(...all.map(p => p.sy));
    const maxY = Math.max(...all.map(p => p.sy));
    const cx = size / 2 - (minX + maxX) / 2;
    const cy = size / 2 - (minY + maxY) / 2 + size * 0.03;

    const str = (p: { sx: number; sy: number }) => `${p.sx + cx},${p.sy + cy}`;
    const pt = (p: { sx: number; sy: number }) => [p.sx + cx, p.sy + cy] as const;

    // --- Front wall details (z=0 plane, iso-projected) ---
    // Door: lower-floor center-left
    const door = (() => {
      const dx = W * 0.44, dy = 0, dw = W * 0.16, dh = Hmid * 0.78;
      return [
        proj(dx, dy, 0),
        proj(dx + dw, dy, 0),
        proj(dx + dw, dy + dh, 0),
        proj(dx, dy + dh, 0),
      ];
    })();
    // Front lower windows (2)
    const frontLowerWindows = (() => {
      const wh = Hmid * 0.52;
      const wy = Hmid * 0.22;
      const slots: Array<Array<ReturnType<typeof proj>>> = [];
      for (const wx of [W * 0.10, W * 0.72]) {
        const ww = W * 0.14;
        slots.push([
          proj(wx, wy, 0),
          proj(wx + ww, wy, 0),
          proj(wx + ww, wy + wh, 0),
          proj(wx, wy + wh, 0),
        ]);
      }
      return slots;
    })();
    // Front upper windows (3)
    const frontUpperWindows = (() => {
      const wh = (H - Hmid) * 0.56;
      const wy = Hmid + (H - Hmid) * 0.22;
      const slots: Array<Array<ReturnType<typeof proj>>> = [];
      for (const wx of [W * 0.09, W * 0.42, W * 0.74]) {
        const ww = W * 0.14;
        slots.push([
          proj(wx, wy, 0),
          proj(wx + ww, wy, 0),
          proj(wx + ww, wy + wh, 0),
          proj(wx, wy + wh, 0),
        ]);
      }
      return slots;
    })();

    // Right wall windows (x=W plane, varying z)
    const rightLowerWindow = (() => {
      const wh = Hmid * 0.52;
      const wy = Hmid * 0.22;
      const zw = D * 0.22;
      const z0 = D * 0.38;
      return [
        proj(W, wy, z0),
        proj(W, wy, z0 + zw),
        proj(W, wy + wh, z0 + zw),
        proj(W, wy + wh, z0),
      ];
    })();
    const rightUpperWindows = (() => {
      const wh = (H - Hmid) * 0.52;
      const wy = Hmid + (H - Hmid) * 0.22;
      const zw = D * 0.17;
      const slots: Array<Array<ReturnType<typeof proj>>> = [];
      for (const z0 of [D * 0.14, D * 0.56]) {
        slots.push([
          proj(W, wy, z0),
          proj(W, wy, z0 + zw),
          proj(W, wy + wh, z0 + zw),
          proj(W, wy + wh, z0),
        ]);
      }
      return slots;
    })();

    return {
      B0, B1, B2, B3, T0, T1, T2, T3, F0, F1, F2, Rf, Rb,
      C0, C1, C2, C0t, C1t, C2t, C3t,
      door, frontLowerWindows, frontUpperWindows,
      rightLowerWindow, rightUpperWindows,
      str, pt, W, H, D,
    };
  }, [size]);

  const g = geo;
  const gradId = `holo-grad-${size.toFixed(0)}`;
  const sideGradId = `holo-side-${size.toFixed(0)}`;
  const roofGradId = `holo-roof-${size.toFixed(0)}`;
  const glowId = `holo-glow-${size.toFixed(0)}`;
  const doorGlowId = `holo-doorglow-${size.toFixed(0)}`;

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Defs>
        <SvgLinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={fillOpacity * 2.2} />
          <Stop offset="1" stopColor={color} stopOpacity={fillOpacity * 0.3} />
        </SvgLinearGradient>
        <SvgLinearGradient id={sideGradId} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={fillOpacity * 1.3} />
          <Stop offset="1" stopColor={color} stopOpacity={fillOpacity * 0.15} />
        </SvgLinearGradient>
        <SvgLinearGradient id={roofGradId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={fillOpacity * 2.8} />
          <Stop offset="1" stopColor={color} stopOpacity={fillOpacity * 1.0} />
        </SvgLinearGradient>
        <RadialGradient id={glowId} cx="50%" cy="60%" r="55%">
          <Stop offset="0" stopColor={color} stopOpacity={0.22} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id={doorGlowId} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={0.6} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>

      {/* Ambient underglow */}
      {glow && (
        <Circle cx={size / 2} cy={size / 2 + size * 0.08} r={size * 0.42}
          fill={`url(#${glowId})`} />
      )}

      {/* --- Hidden-edge hints (back wall silhouette, dashed) --- */}
      <Polyline
        points={[g.str(g.B3), g.str(g.T3), g.str(g.T0)].join(' ')}
        fill="none" stroke={color} strokeOpacity={strokeOpacity * 0.22}
        strokeWidth={0.65} strokeDasharray="2 2.5"
      />
      <Polyline
        points={[g.str(g.T3), g.str(g.T2)].join(' ')}
        fill="none" stroke={color} strokeOpacity={strokeOpacity * 0.22}
        strokeWidth={0.65} strokeDasharray="2 2.5"
      />

      {/* --- Right wall (side, darker) --- */}
      <Polygon
        points={[g.str(g.B1), g.str(g.B2), g.str(g.T2), g.str(g.T1)].join(' ')}
        fill={`url(#${sideGradId})`}
        stroke={color} strokeOpacity={strokeOpacity * 0.78}
        strokeWidth={1.0} strokeLinejoin="round"
      />
      {/* Right side upper windows */}
      {g.rightUpperWindows.map((win, i) => (
        <Polygon
          key={`rsw-${i}`}
          points={win.map(p => g.str(p)).join(' ')}
          fill={color} fillOpacity={0.14}
          stroke={color} strokeOpacity={strokeOpacity * 0.7} strokeWidth={0.65}
        />
      ))}
      <Polygon
        points={g.rightLowerWindow.map(p => g.str(p)).join(' ')}
        fill={color} fillOpacity={0.16}
        stroke={color} strokeOpacity={strokeOpacity * 0.7} strokeWidth={0.65}
      />
      {/* Right wall floor-line */}
      <Line
        x1={g.pt(g.F1)[0]} y1={g.pt(g.F1)[1]} x2={g.pt(g.F2)[0]} y2={g.pt(g.F2)[1]}
        stroke={color} strokeOpacity={strokeOpacity * 0.45} strokeWidth={0.6}
      />

      {/* --- Front wall --- */}
      <Polygon
        points={[g.str(g.B0), g.str(g.B1), g.str(g.T1), g.str(g.T0)].join(' ')}
        fill={`url(#${gradId})`}
        stroke={color} strokeOpacity={strokeOpacity}
        strokeWidth={1.4} strokeLinejoin="round"
      />
      {/* Floor-line on front wall */}
      <Line
        x1={g.pt(g.F0)[0]} y1={g.pt(g.F0)[1]} x2={g.pt(g.F1)[0]} y2={g.pt(g.F1)[1]}
        stroke={color} strokeOpacity={strokeOpacity * 0.55} strokeWidth={0.7}
      />

      {/* Front door glow + door */}
      {glow && (() => {
        const [a0, a1] = g.pt(g.door[0]);
        const [c0, c1] = g.pt(g.door[2]);
        const dcx = (a0 + c0) / 2;
        const dcy = (a1 + c1) / 2;
        return (
          <Circle cx={dcx} cy={dcy} r={size * 0.09} fill={`url(#${doorGlowId})`} />
        );
      })()}
      <Polygon
        points={g.door.map(p => g.str(p)).join(' ')}
        fill={color} fillOpacity={0.26}
        stroke={color} strokeOpacity={strokeOpacity * 0.95} strokeWidth={0.9}
      />

      {/* Front windows */}
      {g.frontLowerWindows.map((win, i) => (
        <WindowGlyph key={`flw-${i}`} pts={win} proj={g.pt} color={color} strokeOpacity={strokeOpacity * 0.85} fillOpacity={0.17} />
      ))}
      {g.frontUpperWindows.map((win, i) => (
        <WindowGlyph key={`fuw-${i}`} pts={win} proj={g.pt} color={color} strokeOpacity={strokeOpacity * 0.85} fillOpacity={0.17} />
      ))}

      {/* --- Roof front plane (T0, T1, Rb, Rf) --- */}
      <Polygon
        points={[g.str(g.T0), g.str(g.T1), g.str(g.Rb), g.str(g.Rf)].join(' ')}
        fill={`url(#${roofGradId})`}
        stroke={color} strokeOpacity={strokeOpacity}
        strokeWidth={1.4} strokeLinejoin="round"
      />
      {/* Roof right plane (T1, T2, Rb) — gable face visible */}
      <Polygon
        points={[g.str(g.T1), g.str(g.T2), g.str(g.Rb)].join(' ')}
        fill={color} fillOpacity={fillOpacity * 0.7}
        stroke={color} strokeOpacity={strokeOpacity * 0.9}
        strokeWidth={1.1} strokeLinejoin="round"
      />
      {/* Ridge accent */}
      <Line
        x1={g.pt(g.Rf)[0]} y1={g.pt(g.Rf)[1]} x2={g.pt(g.Rb)[0]} y2={g.pt(g.Rb)[1]}
        stroke={color} strokeOpacity={strokeOpacity} strokeWidth={1.5}
      />

      {/* --- Chimney --- */}
      <Polygon
        points={[g.str(g.C0), g.str(g.C1), g.str(g.C1t), g.str(g.C0t)].join(' ')}
        fill={color} fillOpacity={fillOpacity * 1.2}
        stroke={color} strokeOpacity={strokeOpacity * 0.9} strokeWidth={0.9}
      />
      <Polygon
        points={[g.str(g.C1), g.str(g.C2), g.str(g.C2t), g.str(g.C1t)].join(' ')}
        fill={color} fillOpacity={fillOpacity * 0.6}
        stroke={color} strokeOpacity={strokeOpacity * 0.85} strokeWidth={0.8}
      />
      <Polygon
        points={[g.str(g.C0t), g.str(g.C1t), g.str(g.C2t), g.str(g.C3t)].join(' ')}
        fill={color} fillOpacity={fillOpacity * 1.5}
        stroke={color} strokeOpacity={strokeOpacity * 0.95} strokeWidth={0.9}
      />

      {/* Ground plate (very faint) */}
      <Polygon
        points={[g.str(g.B0), g.str(g.B1), g.str(g.B2), g.str(g.B3)].join(' ')}
        fill="none" stroke={color} strokeOpacity={strokeOpacity * 0.4} strokeWidth={0.7}
      />
    </Svg>
  );
}

function WindowGlyph({
  pts, proj, color, strokeOpacity, fillOpacity,
}: {
  pts: Array<{ sx: number; sy: number }>;
  proj: (p: { sx: number; sy: number }) => readonly [number, number];
  color: string;
  strokeOpacity: number;
  fillOpacity: number;
}) {
  const [a, b, c, d] = pts;
  const [a0, a1] = proj(a);
  const [b0, b1] = proj(b);
  const [c0, c1] = proj(c);
  const [d0, d1] = proj(d);
  return (
    <G>
      <Polygon
        points={[`${a0},${a1}`, `${b0},${b1}`, `${c0},${c1}`, `${d0},${d1}`].join(' ')}
        fill={color} fillOpacity={fillOpacity}
        stroke={color} strokeOpacity={strokeOpacity} strokeWidth={0.75}
      />
      <Line
        x1={(a0 + b0) / 2} y1={(a1 + b1) / 2} x2={(d0 + c0) / 2} y2={(d1 + c1) / 2}
        stroke={color} strokeOpacity={strokeOpacity * 0.65} strokeWidth={0.55}
      />
      <Line
        x1={(a0 + d0) / 2} y1={(a1 + d1) / 2} x2={(b0 + c0) / 2} y2={(b1 + c1) / 2}
        stroke={color} strokeOpacity={strokeOpacity * 0.65} strokeWidth={0.55}
      />
    </G>
  );
}
