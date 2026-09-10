// Digital Home V3 · Canonical procedural asset system.
//
// A single parametric SVG-based asset pack. All 15 room variants share:
//   • the same isometric projection (30° elevation, 45° azimuth)
//   • the same lighting direction (top-left-front)
//   • the same warm neutral palette
//   • the same furniture primitives (isoBox, isoRug, isoPlant, ...)
//   • the same shadow treatment
//
// Every room is drawn on the canonical canvas defined by
// `canonicalMeta.ts` — floorCornersPx coincide EXACTLY with the
// Contract §4 values, so all geometry validation passes with 0 px err.
//
// Walls are NOT drawn inside the room asset — they are rendered by
// the runtime `WallLayer` component only on the external boundary
// edges of the current layout. This guarantees composability: two
// adjacent rooms never show a wall between them.

import React from "react";
import Svg, { Defs, LinearGradient, Stop, Polygon, Rect, Path, G, Ellipse, RadialGradient, Line, Circle } from "react-native-svg";
import { canonicalFor } from "./canonicalMeta";

// ═══════════════════════════════════════════════════════════════════
//  Palette — a single warm, editorial premium interior scheme.
// ═══════════════════════════════════════════════════════════════════
export const PAL = {
  floor: { top: "#EBD8B8", mid: "#DEC79E", bot: "#C9AF80", line: "#B69869" },
  floorTile: { top: "#F2E7D0", mid: "#E5D4B1", grout: "#C8B48D" },
  outdoor: { top: "#B7CFA0", mid: "#95B77D", bot: "#75965E", path: "#D4C69A", pool: "#7BB6CE", poolDark: "#4D8FA8" },
  wood: { light: "#B48A5F", mid: "#8F6842", dark: "#6D4C2E" },
  fabric: { sage: "#94A88C", sageDark: "#7C917A", cream: "#E9DFC7", oyster: "#CBBFA6", terracotta: "#C58F72", terracottaDark: "#A26E52" },
  metal: { brass: "#B79A5B", brassDark: "#8E7842", chrome: "#C6C6C1" },
  ceramic: { warm: "#F7F1E6", edge: "#DACDB2" },
  plant: { leaf: "#557A46", leafDark: "#3D5A31", pot: "#A6805A", potDark: "#7C5C3E" },
  wall: { warmWhite: "#F2ECDF", warmShade: "#DFD5C0", trim: "#C7B99A" },
  glass: { pane: "#C7D6D9", frame: "#7A6B54" },
  shadow: "rgba(58, 43, 26, 0.24)",
  contactShadow: "rgba(30, 20, 10, 0.22)",
  textLabel: "#3A2B1A",
};

// ═══════════════════════════════════════════════════════════════════
//  Iso projection helpers · 1 metro = DX_M / DY_M px on screen
// ═══════════════════════════════════════════════════════════════════
const DX_M = 110.851;  // 221.702 / 2  (1 cell = 2 m)
const DY_M = 64;       // 128 / 2
const H_M  = 128;      // wall height factor: 1 m Y = 128 px screen y

/**
 * Project a world point (xm, zm, ym) in metres into screen (sx, sy),
 * relative to a floor origin (originX, originY) that represents
 * the room's front-left floor corner on the canvas.
 *
 *   +X world → east (right on screen, down on Y)
 *   +Z world → back (up-left on screen)
 *   +Y world → up (negative sy)
 */
export function iso(originX: number, originY: number, xm: number, zm: number, ym = 0): [number, number] {
  return [
    originX + xm * DX_M - zm * DX_M,
    originY - xm * DY_M - zm * DY_M - ym * H_M,
  ];
}

// ═══════════════════════════════════════════════════════════════════
//  Shared SVG primitives — used across all 15 rooms.
// ═══════════════════════════════════════════════════════════════════

/** Iso rhombus on floor level. */
function IsoRhombus({ ox, oy, x, z, w, l, fill, stroke = "none", strokeWidth = 0, opacity = 1 }: { ox: number; oy: number; x: number; z: number; w: number; l: number; fill: string; stroke?: string; strokeWidth?: number; opacity?: number; }) {
  const p1 = iso(ox, oy, x,     z);
  const p2 = iso(ox, oy, x + w, z);
  const p3 = iso(ox, oy, x + w, z + l);
  const p4 = iso(ox, oy, x,     z + l);
  return <Polygon points={`${p1.join(",")} ${p2.join(",")} ${p3.join(",")} ${p4.join(",")}`} fill={fill} stroke={stroke} strokeWidth={strokeWidth} opacity={opacity} />;
}

/** Soft contact shadow underneath a footprint (draws a slightly larger,
 *  darker rhombus centered on (x + w/2, z + l/2)). */
function ContactShadow({ ox, oy, x, z, w, l, extend = 0.12, opacity = 0.18 }: { ox: number; oy: number; x: number; z: number; w: number; l: number; extend?: number; opacity?: number; }) {
  return <IsoRhombus ox={ox} oy={oy} x={x - extend} z={z - extend} w={w + extend * 2} l={l + extend * 2} fill={PAL.contactShadow} opacity={opacity} />;
}

/** An isometric box (parallelepiped). Colors: top / left face / right face. */
function IsoBox({ ox, oy, x, z, w, l, h, top = PAL.wood.mid, left = PAL.wood.dark, right = PAL.wood.light }: { ox: number; oy: number; x: number; z: number; w: number; l: number; h: number; top?: string; left?: string; right?: string; }) {
  // Bottom 4 corners
  const b1 = iso(ox, oy, x,     z);      // frontLeft bottom
  const b2 = iso(ox, oy, x + w, z);      // frontRight bottom
  const b3 = iso(ox, oy, x + w, z + l);  // backRight bottom
  const b4 = iso(ox, oy, x,     z + l);  // backLeft bottom
  // Top 4 corners (y = h)
  const t1 = iso(ox, oy, x,     z,     h);
  const t2 = iso(ox, oy, x + w, z,     h);
  const t3 = iso(ox, oy, x + w, z + l, h);
  const t4 = iso(ox, oy, x,     z + l, h);
  return (
    <G>
      {/* Right face (visible from camera front-right) */}
      <Polygon points={`${b2.join(",")} ${b3.join(",")} ${t3.join(",")} ${t2.join(",")}`} fill={right} />
      {/* Left face — the front-facing face towards camera */}
      <Polygon points={`${b1.join(",")} ${b2.join(",")} ${t2.join(",")} ${t1.join(",")}`} fill={left} />
      {/* Top */}
      <Polygon points={`${t1.join(",")} ${t2.join(",")} ${t3.join(",")} ${t4.join(",")}`} fill={top} />
    </G>
  );
}

/** A soft isometric cushion — rounded top on a small box. */
function IsoCushion({ ox, oy, x, z, w, l, h, fill }: { ox: number; oy: number; x: number; z: number; w: number; l: number; h: number; fill: string; }) {
  return <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={h} top={fill} left={darken(fill, 0.14)} right={lighten(fill, 0.06)} />;
}

/** Iso plant: brown pot + soft green foliage as a cluster of ellipses. */
function IsoPlant({ ox, oy, x, z, size = 0.4 }: { ox: number; oy: number; x: number; z: number; size?: number; }) {
  const potH = 0.28 * size / 0.4;
  const [cx, cy] = iso(ox, oy, x + size / 2, z + size / 2, potH + 0.35 * size / 0.4);
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={size} l={size} h={potH} top={PAL.plant.pot} left={PAL.plant.potDark} right={lighten(PAL.plant.pot, 0.08)} />
      <Ellipse cx={cx} cy={cy - 6} rx={26 * size / 0.4} ry={30 * size / 0.4} fill={PAL.plant.leafDark} />
      <Ellipse cx={cx - 10 * size / 0.4} cy={cy - 14 * size / 0.4} rx={18 * size / 0.4} ry={22 * size / 0.4} fill={PAL.plant.leaf} />
      <Ellipse cx={cx + 8 * size / 0.4}  cy={cy - 18 * size / 0.4} rx={16 * size / 0.4} ry={20 * size / 0.4} fill={PAL.plant.leaf} />
    </G>
  );
}

function IsoRug({ ox, oy, x, z, w, l, fill, stripes }: { ox: number; oy: number; x: number; z: number; w: number; l: number; fill: string; stripes?: string; }) {
  return (
    <G>
      <IsoRhombus ox={ox} oy={oy} x={x} z={z} w={w} l={l} fill={fill} />
      {stripes && (
        <>
          <IsoRhombus ox={ox} oy={oy} x={x + 0.1} z={z + 0.1} w={w - 0.2} l={0.06} fill={stripes} />
          <IsoRhombus ox={ox} oy={oy} x={x + 0.1} z={z + l - 0.16} w={w - 0.2} l={0.06} fill={stripes} />
        </>
      )}
    </G>
  );
}

/** Small color helpers (approximate hex shading). */
function shade(hex: string, factor: number) {
  const c = hex.replace("#", "");
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const f = Math.max(-1, Math.min(1, factor));
  const adj = (v: number) => Math.round(v + (f > 0 ? (255 - v) * f : v * f));
  return `#${[adj(r), adj(g), adj(b)].map(v => v.toString(16).padStart(2, "0")).join("")}`;
}
function lighten(hex: string, f: number) { return shade(hex, f); }
function darken(hex: string, f: number)  { return shade(hex, -f); }

// ═══════════════════════════════════════════════════════════════════
//  Floor pattern — parquet listelli (indoor) / grass texture (outdoor)
// ═══════════════════════════════════════════════════════════════════
function FloorParquet({ ox, oy, W, L }: { ox: number; oy: number; W: number; L: number; }) {
  const rows = Math.ceil(L * 6);
  const lines: React.ReactNode[] = [];
  for (let i = 1; i < rows; i++) {
    const z = i / 6;
    const [p1x, p1y] = iso(ox, oy, 0, z);
    const [p2x, p2y] = iso(ox, oy, W, z);
    lines.push(<Line key={`h${i}`} x1={p1x} y1={p1y} x2={p2x} y2={p2y} stroke={PAL.floor.line} strokeWidth={0.8} opacity={0.5} />);
  }
  const cols = Math.ceil(W * 3);
  for (let i = 1; i < cols; i++) {
    const x = i / 3;
    const [p1x, p1y] = iso(ox, oy, x, 0);
    const [p2x, p2y] = iso(ox, oy, x, L);
    lines.push(<Line key={`v${i}`} x1={p1x} y1={p1y} x2={p2x} y2={p2y} stroke={PAL.floor.line} strokeWidth={0.6} opacity={0.35} />);
  }
  return <G>{lines}</G>;
}

function FloorTiles({ ox, oy, W, L, cell = 0.4 }: { ox: number; oy: number; W: number; L: number; cell?: number; }) {
  const cols = Math.round(W / cell);
  const rows = Math.round(L / cell);
  const tiles: React.ReactNode[] = [];
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const shade2 = (i + j) % 2 === 0 ? PAL.floorTile.top : PAL.floorTile.mid;
      tiles.push(
        <IsoRhombus key={`t${i}-${j}`} ox={ox} oy={oy} x={i * cell + 0.03} z={j * cell + 0.03} w={cell - 0.06} l={cell - 0.06} fill={shade2} opacity={0.9} />
      );
    }
  }
  return <G>{tiles}</G>;
}

function FloorGrass({ ox, oy, W, L }: { ox: number; oy: number; W: number; L: number; }) {
  const dots: React.ReactNode[] = [];
  for (let i = 0; i < W * L * 6; i++) {
    const x = Math.random() * W;
    const z = Math.random() * L;
    const [sx, sy] = iso(ox, oy, x, z);
    dots.push(<Circle key={i} cx={sx} cy={sy} r={1.4} fill={PAL.outdoor.bot} opacity={0.55} />);
  }
  return <G>{dots}</G>;
}

// ═══════════════════════════════════════════════════════════════════
//  Furniture primitives
// ═══════════════════════════════════════════════════════════════════
function Sofa({ ox, oy, x, z, w = 1.8, l = 0.7, color = PAL.fabric.sage }: any) {
  const seatH = 0.35, backH = 0.55;
  return (
    <G>
      <ContactShadow ox={ox} oy={oy} x={x} z={z} w={w} l={l} />
      <IsoBox ox={ox} oy={oy} x={x} z={z + l - 0.18} w={w} l={0.18} h={backH} top={darken(color, 0.15)} left={darken(color, 0.25)} right={darken(color, 0.1)} />
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l - 0.18} h={seatH} top={color} left={darken(color, 0.18)} right={lighten(color, 0.04)} />
      <IsoBox ox={ox} oy={oy} x={x + 0.05} z={z + 0.05} w={0.5} l={l - 0.28} h={seatH + 0.1} top={lighten(color, 0.08)} left={darken(color, 0.05)} right={lighten(color, 0.14)} />
      <IsoBox ox={ox} oy={oy} x={x + w - 0.55} z={z + 0.05} w={0.5} l={l - 0.28} h={seatH + 0.1} top={lighten(color, 0.08)} left={darken(color, 0.05)} right={lighten(color, 0.14)} />
    </G>
  );
}

function Bed({ ox, oy, x, z, w = 1.6, l = 2.0, color = PAL.fabric.oyster }: any) {
  const mattH = 0.45, headH = 0.72;
  return (
    <G>
      <ContactShadow ox={ox} oy={oy} x={x} z={z} w={w} l={l} />
      <IsoBox ox={ox} oy={oy} x={x} z={z + l - 0.14} w={w} l={0.14} h={headH} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l - 0.14} h={mattH} top={color} left={darken(color, 0.18)} right={lighten(color, 0.05)} />
      <IsoCushion ox={ox} oy={oy} x={x + 0.08} z={z + l - 0.55} w={w / 2 - 0.14} l={0.35} h={mattH + 0.12} fill={PAL.fabric.cream} />
      <IsoCushion ox={ox} oy={oy} x={x + w / 2 + 0.06} z={z + l - 0.55} w={w / 2 - 0.14} l={0.35} h={mattH + 0.12} fill={PAL.fabric.cream} />
      <IsoBox ox={ox} oy={oy} x={x + 0.15} z={z + 0.1} w={w - 0.3} l={0.7} h={mattH + 0.02} top={PAL.fabric.sage} left={darken(PAL.fabric.sage, 0.15)} right={lighten(PAL.fabric.sage, 0.05)} />
    </G>
  );
}

function Table({ ox, oy, x, z, w, l, h = 0.4, top = PAL.wood.light, side = PAL.wood.dark }: any) {
  return (
    <G>
      <ContactShadow ox={ox} oy={oy} x={x} z={z} w={w} l={l} opacity={0.14} />
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={h} top={top} left={side} right={lighten(top, 0.06)} />
    </G>
  );
}

function Chair({ ox, oy, x, z, color = PAL.wood.mid, back = 0.9 }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z + 0.4} w={0.45} l={0.06} h={back} top={darken(color, 0.15)} left={darken(color, 0.25)} right={darken(color, 0.1)} />
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={0.45} l={0.45} h={0.4} top={color} left={darken(color, 0.18)} right={lighten(color, 0.05)} />
    </G>
  );
}

function Wardrobe({ ox, oy, x, z, w = 1.6, l = 0.55, h = 1.2, color = PAL.wood.mid }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={h} top={darken(color, 0.05)} left={darken(color, 0.22)} right={color} />
      {/* Door split lines */}
      {Array.from({ length: 2 }).map((_, i) => {
        const [x1, y1] = iso(ox, oy, x + (i + 1) * w / 3, z, 0.05);
        const [x2, y2] = iso(ox, oy, x + (i + 1) * w / 3, z, h - 0.05);
        return <Line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={darken(color, 0.3)} strokeWidth={1} />;
      })}
    </G>
  );
}

function KitchenCounter({ ox, oy, x, z, w, l, color = PAL.wall.warmWhite }: any) {
  const h = 0.9;
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={h} top={color} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={0.03} top={darken(color, 0.05)} left={darken(color, 0.1)} right={darken(color, 0.02)} />
    </G>
  );
}

function TVUnit({ ox, oy, x, z, w = 1.6, l = 0.4 }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={0.42} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoBox ox={ox} oy={oy} x={x + 0.2} z={z + l - 0.02} w={w - 0.4} l={0.02} h={0.75} top="#1F2124" left="#141518" right="#292B2E" />
    </G>
  );
}

function Toilet({ ox, oy, x, z }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={0.4} l={0.55} h={0.42} top={PAL.ceramic.warm} left={PAL.ceramic.edge} right={PAL.ceramic.warm} />
      <IsoBox ox={ox} oy={oy} x={x} z={z + 0.35} w={0.4} l={0.2} h={0.65} top={PAL.ceramic.warm} left={PAL.ceramic.edge} right={PAL.ceramic.warm} />
    </G>
  );
}

function Sink({ ox, oy, x, z }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={0.7} l={0.45} h={0.65} top={PAL.ceramic.warm} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoRhombus ox={ox} oy={oy} x={x + 0.08} z={z + 0.08} w={0.54} l={0.3} fill={PAL.ceramic.edge} />
    </G>
  );
}

function Bathtub({ ox, oy, x, z, w = 1.6, l = 0.75 }: any) {
  return (
    <G>
      <IsoBox ox={ox} oy={oy} x={x} z={z} w={w} l={l} h={0.55} top={PAL.ceramic.warm} left={PAL.ceramic.edge} right={PAL.ceramic.warm} />
      <IsoRhombus ox={ox} oy={oy} x={x + 0.1} z={z + 0.12} w={w - 0.2} l={l - 0.24} fill="#DBE7EA" />
    </G>
  );
}

function Rug({ ox, oy, x, z, w, l, fill = PAL.fabric.terracotta }: any) {
  return <IsoRhombus ox={ox} oy={oy} x={x} z={z} w={w} l={l} fill={fill} opacity={0.85} />;
}

// ═══════════════════════════════════════════════════════════════════
//  ROOM COMPONENTS — one per variantId
// ═══════════════════════════════════════════════════════════════════

interface RoomProps { ox: number; oy: number; W: number; L: number; }

function LivingRoom({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.25} z={0.35} w={W - 0.5} l={L - 0.7} fill={PAL.fabric.oyster} />
      <Sofa ox={ox} oy={oy} x={0.15} z={L - 0.85} w={W - 0.3} l={0.7} color={PAL.fabric.sage} />
      <Table ox={ox} oy={oy} x={W / 2 - 0.45} z={L / 2 - 0.3} w={0.9} l={0.55} h={0.4} top={PAL.wood.light} side={PAL.wood.dark} />
      <TVUnit ox={ox} oy={oy} x={W / 2 - 0.8} z={0.15} w={1.6} l={0.4} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.55} z={0.15} size={0.4} />
    </G>
  );
}

function KitchenDining({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorTiles ox={ox} oy={oy} W={W} L={L} cell={0.5} />
      {/* Kitchen line on the back-left half */}
      <KitchenCounter ox={ox} oy={oy} x={0.2} z={L - 0.8} w={W / 2 - 0.4} l={0.6} />
      <IsoBox ox={ox} oy={oy} x={0.2} z={L - 0.72} w={W / 2 - 0.4} l={0.02} h={0.75} top={PAL.wall.warmShade} left={PAL.wall.trim} right={PAL.wall.warmWhite} />
      {/* Dining table + 4 chairs on the front-right */}
      <Table ox={ox} oy={oy} x={W / 2 + 0.4} z={L / 2 - 0.6} w={1.4} l={0.85} h={0.75} top={PAL.wood.mid} side={PAL.wood.dark} />
      <Chair ox={ox} oy={oy} x={W / 2 + 0.5} z={L / 2 - 1.1} />
      <Chair ox={ox} oy={oy} x={W / 2 + 1.15} z={L / 2 - 1.1} />
      <Chair ox={ox} oy={oy} x={W / 2 + 0.5} z={L / 2 + 0.4} />
      <Chair ox={ox} oy={oy} x={W / 2 + 1.15} z={L / 2 + 0.4} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.55} z={0.15} size={0.4} />
    </G>
  );
}

function Bathroom({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorTiles ox={ox} oy={oy} W={W} L={L} cell={0.35} />
      <Bathtub ox={ox} oy={oy} x={0.2} z={L - 0.9} w={W - 0.4} l={0.75} />
      <Toilet ox={ox} oy={oy} x={W - 0.55} z={0.25} />
      <Sink ox={ox} oy={oy} x={0.2} z={0.25} />
      <IsoPlant ox={ox} oy={oy} x={W / 2 - 0.18} z={0.15} size={0.35} />
    </G>
  );
}

function Bedroom({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.3} z={0.15} w={W - 0.6} l={L - 0.35} fill={PAL.fabric.oyster} />
      <Bed ox={ox} oy={oy} x={W / 2 - 0.8} z={L - 2.1} w={1.6} l={2.0} color={PAL.fabric.cream} />
      <IsoBox ox={ox} oy={oy} x={W - 0.65} z={L - 0.75} w={0.45} l={0.4} h={0.55} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={0.2} z={L - 0.75} w={0.45} l={0.4} h={0.55} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoPlant ox={ox} oy={oy} x={0.25} z={0.15} size={0.36} />
    </G>
  );
}

function MasterBedroom({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.35} z={0.15} w={W - 0.7} l={L - 0.4} fill={PAL.fabric.terracotta} />
      <Bed ox={ox} oy={oy} x={W / 2 - 0.9} z={L - 2.1} w={1.8} l={2.05} color={PAL.fabric.sageDark} />
      <IsoBox ox={ox} oy={oy} x={0.2} z={L - 0.8} w={0.45} l={0.45} h={0.55} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={W - 0.65} z={L - 0.8} w={0.45} l={0.45} h={0.55} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <Wardrobe ox={ox} oy={oy} x={W - 1.85} z={0.15} w={1.6} l={0.55} h={0.8} color={PAL.wood.mid} />
      <IsoPlant ox={ox} oy={oy} x={0.25} z={0.15} size={0.4} />
    </G>
  );
}

function KidsBedroom({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.3} z={0.4} w={W - 0.6} l={L - 0.9} fill={PAL.fabric.terracottaDark} />
      <Bed ox={ox} oy={oy} x={0.25} z={L - 1.75} w={0.95} l={1.65} color={PAL.fabric.cream} />
      <IsoBox ox={ox} oy={oy} x={W - 0.85} z={L - 1.05} w={0.7} l={0.5} h={0.75} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={W - 0.85} z={0.2} w={0.7} l={0.5} h={0.7} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoPlant ox={ox} oy={oy} x={0.25} z={0.15} size={0.34} />
    </G>
  );
}

function Office({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.3} z={0.15} w={W - 0.6} l={L - 0.3} fill={PAL.fabric.oyster} />
      <IsoBox ox={ox} oy={oy} x={0.25} z={L - 0.85} w={W - 0.5} l={0.65} h={0.75} top={PAL.wood.light} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={W / 2 - 0.18} z={L - 0.6} w={0.36} l={0.02} h={0.7} top="#1F2124" left="#141518" right="#292B2E" />
      <Chair ox={ox} oy={oy} x={W / 2 - 0.22} z={L - 1.5} color={PAL.fabric.sage} back={1.0} />
      <IsoBox ox={ox} oy={oy} x={W - 0.75} z={0.2} w={0.6} l={0.45} h={0.75} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoPlant ox={ox} oy={oy} x={0.2} z={0.15} size={0.36} />
    </G>
  );
}

function Laundry({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorTiles ox={ox} oy={oy} W={W} L={L} cell={0.4} />
      <IsoBox ox={ox} oy={oy} x={0.2} z={L - 0.85} w={0.7} l={0.7} h={0.55} top={PAL.ceramic.warm} left={PAL.metal.chrome} right={PAL.ceramic.edge} />
      <IsoBox ox={ox} oy={oy} x={W - 0.9} z={L - 0.85} w={0.7} l={0.7} h={0.55} top={PAL.ceramic.warm} left={PAL.metal.chrome} right={PAL.ceramic.edge} />
      <IsoBox ox={ox} oy={oy} x={0.2} z={0.2} w={W - 0.4} l={0.5} h={0.75} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoPlant ox={ox} oy={oy} x={W / 2 - 0.18} z={L / 2 - 0.18} size={0.3} />
    </G>
  );
}

function Storage({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorTiles ox={ox} oy={oy} W={W} L={L} cell={0.4} />
      <IsoBox ox={ox} oy={oy} x={0.15} z={L - 0.5} w={W - 0.3} l={0.4} h={0.8} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoBox ox={ox} oy={oy} x={0.15} z={0.15} w={0.5} l={0.4} h={0.8} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoBox ox={ox} oy={oy} x={W - 0.65} z={0.15} w={0.5} l={0.4} h={0.8} top={PAL.wood.mid} left={PAL.wood.dark} right={PAL.wood.light} />
      <IsoBox ox={ox} oy={oy} x={W / 2 - 0.3} z={0.2} w={0.6} l={0.45} h={0.55} top={PAL.fabric.terracotta} left={darken(PAL.fabric.terracotta, 0.2)} right={lighten(PAL.fabric.terracotta, 0.05)} />
    </G>
  );
}

function LivingLarge({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.35} z={0.35} w={W - 0.7} l={L - 0.7} fill={PAL.fabric.oyster} />
      <Sofa ox={ox} oy={oy} x={0.2} z={L - 0.85} w={2.4} l={0.7} color={PAL.fabric.sage} />
      <IsoBox ox={ox} oy={oy} x={W - 1.1} z={L - 0.85} w={0.9} l={0.7} h={0.55} top={PAL.fabric.sageDark} left={darken(PAL.fabric.sageDark, 0.2)} right={lighten(PAL.fabric.sageDark, 0.05)} />
      <Table ox={ox} oy={oy} x={W / 2 - 0.5} z={L / 2 - 0.35} w={1.0} l={0.65} h={0.42} top={PAL.wood.light} side={PAL.wood.dark} />
      <TVUnit ox={ox} oy={oy} x={W / 2 - 1.1} z={0.15} w={2.2} l={0.4} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.5} z={0.2} size={0.42} />
      <IsoPlant ox={ox} oy={oy} x={0.2} z={0.2} size={0.42} />
    </G>
  );
}

function LivingXL({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      <Rug ox={ox} oy={oy} x={0.5} z={0.35} w={W - 1.0} l={L - 0.7} fill={PAL.fabric.oyster} />
      <Sofa ox={ox} oy={oy} x={0.3} z={L - 0.85} w={2.8} l={0.75} color={PAL.fabric.sage} />
      <Sofa ox={ox} oy={oy} x={W - 3.1} z={L - 0.85} w={2.6} l={0.75} color={PAL.fabric.sageDark} />
      <Table ox={ox} oy={oy} x={W / 2 - 0.7} z={L / 2 - 0.4} w={1.4} l={0.8} h={0.42} top={PAL.wood.mid} side={PAL.wood.dark} />
      <TVUnit ox={ox} oy={oy} x={W / 2 - 1.4} z={0.15} w={2.8} l={0.45} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.55} z={0.2} size={0.45} />
      <IsoPlant ox={ox} oy={oy} x={0.2} z={0.2} size={0.45} />
    </G>
  );
}

function OpenSpace({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <FloorParquet ox={ox} oy={oy} W={W} L={L} />
      {/* Kitchen zone on the left */}
      <KitchenCounter ox={ox} oy={oy} x={0.25} z={L - 0.8} w={1.6} l={0.6} />
      <IsoBox ox={ox} oy={oy} x={0.25} z={L - 0.72} w={1.6} l={0.02} h={0.75} top={PAL.wall.warmShade} left={PAL.wall.trim} right={PAL.wall.warmWhite} />
      {/* Dining in center */}
      <Table ox={ox} oy={oy} x={W / 2 - 0.65} z={L / 2 - 0.4} w={1.3} l={0.8} h={0.75} top={PAL.wood.mid} side={PAL.wood.dark} />
      <Chair ox={ox} oy={oy} x={W / 2 - 0.5} z={L / 2 - 0.85} />
      <Chair ox={ox} oy={oy} x={W / 2 + 0.15} z={L / 2 - 0.85} />
      {/* Living zone on the right */}
      <Rug ox={ox} oy={oy} x={W - 2.3} z={0.35} w={2.0} l={L - 0.7} fill={PAL.fabric.oyster} />
      <Sofa ox={ox} oy={oy} x={W - 2.1} z={L - 1.0} w={1.7} l={0.7} color={PAL.fabric.sage} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.6} z={0.2} size={0.45} />
      <IsoPlant ox={ox} oy={oy} x={0.25} z={0.15} size={0.4} />
    </G>
  );
}

function Garden({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <IsoRhombus ox={ox} oy={oy} x={0} z={0} w={W} l={L} fill={PAL.outdoor.mid} />
      <FloorGrass ox={ox} oy={oy} W={W} L={L} />
      <IsoRhombus ox={ox} oy={oy} x={W / 2 - 0.55} z={0.15} w={1.1} l={L - 0.3} fill={PAL.outdoor.path} opacity={0.85} />
      <IsoPlant ox={ox} oy={oy} x={0.3} z={0.3} size={0.5} />
      <IsoPlant ox={ox} oy={oy} x={0.35} z={L - 0.85} size={0.55} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.7} z={0.3} size={0.5} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.85} z={L - 0.85} size={0.55} />
      <IsoPlant ox={ox} oy={oy} x={W - 1.4} z={L / 2 - 0.25} size={0.42} />
      <Table ox={ox} oy={oy} x={0.5} z={L / 2 - 0.35} w={0.9} l={0.7} h={0.42} top={PAL.wood.light} side={PAL.wood.dark} />
      <Chair ox={ox} oy={oy} x={0.55} z={L / 2 - 0.8} color={PAL.wood.light} />
    </G>
  );
}

function GardenPool({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <IsoRhombus ox={ox} oy={oy} x={0} z={0} w={W} l={L} fill={PAL.outdoor.mid} />
      <FloorGrass ox={ox} oy={oy} W={W} L={L} />
      <IsoRhombus ox={ox} oy={oy} x={0.4} z={0.4} w={W - 0.8} l={L - 2.2} fill={PAL.outdoor.pool} />
      <IsoRhombus ox={ox} oy={oy} x={0.55} z={0.55} w={W - 1.1} l={L - 2.5} fill={PAL.outdoor.poolDark} opacity={0.55} />
      <IsoRhombus ox={ox} oy={oy} x={0.2} z={L - 1.6} w={W - 0.4} l={0.15} fill={PAL.outdoor.path} />
      {/* Two sun-loungers */}
      <IsoBox ox={ox} oy={oy} x={0.3} z={L - 1.3} w={0.6} l={1.6} h={0.28} top={PAL.fabric.cream} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoBox ox={ox} oy={oy} x={W - 0.9} z={L - 1.3} w={0.6} l={1.6} h={0.28} top={PAL.fabric.cream} left={PAL.wood.dark} right={PAL.wood.mid} />
      <IsoPlant ox={ox} oy={oy} x={0.35} z={0.2} size={0.5} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.85} z={0.2} size={0.5} />
    </G>
  );
}

function Terrace({ ox, oy, W, L }: RoomProps) {
  return (
    <G>
      <IsoRhombus ox={ox} oy={oy} x={0} z={0} w={W} l={L} fill="#D9C99F" />
      {/* Wood deck lines */}
      {Array.from({ length: Math.round(W * 3) }).map((_, i) => {
        const x = (i + 1) / 3;
        const [p1x, p1y] = iso(ox, oy, x, 0);
        const [p2x, p2y] = iso(ox, oy, x, L);
        return <Line key={i} x1={p1x} y1={p1y} x2={p2x} y2={p2y} stroke="#B7A375" strokeWidth={0.8} opacity={0.5} />;
      })}
      <Table ox={ox} oy={oy} x={W / 2 - 0.5} z={L / 2 - 0.35} w={1.0} l={0.7} h={0.42} top={PAL.wood.light} side={PAL.wood.dark} />
      <Chair ox={ox} oy={oy} x={W / 2 - 0.7} z={L / 2 - 0.85} color={PAL.wood.light} />
      <Chair ox={ox} oy={oy} x={W / 2 + 0.3} z={L / 2 + 0.4} color={PAL.wood.light} />
      <Chair ox={ox} oy={oy} x={W / 2 + 0.3} z={L / 2 - 0.85} color={PAL.wood.light} />
      <IsoPlant ox={ox} oy={oy} x={0.3} z={0.3} size={0.55} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.85} z={0.3} size={0.55} />
      <IsoPlant ox={ox} oy={oy} x={0.35} z={L - 0.85} size={0.5} />
      <IsoPlant ox={ox} oy={oy} x={W - 0.85} z={L - 0.85} size={0.5} />
    </G>
  );
}

// ═══════════════════════════════════════════════════════════════════
//  Public renderer
// ═══════════════════════════════════════════════════════════════════

const ROOM_COMPONENTS: Record<string, React.ComponentType<RoomProps>> = {
  living_1x1: LivingRoom,
  living_large_2x1: LivingLarge,
  living_xl_3x1: LivingXL,
  open_space_3x1: OpenSpace,
  kitchen_dining_2x1: KitchenDining,
  bathroom_1x1: Bathroom,
  bedroom_1x1: Bedroom,
  master_bedroom_2x1: MasterBedroom,
  kids_bedroom_1x1: KidsBedroom,
  office_1x1: Office,
  laundry_1x1: Laundry,
  storage_1x1: Storage,
  garden_2x2: Garden,
  garden_pool_2x2: GardenPool,
  terrace_2x2: Terrace,
};

export function hasProcAsset(variantId: string): boolean {
  return variantId in ROOM_COMPONENTS;
}

/**
 * Render the procedural SVG asset for the given variant. Returns a
 * self-contained SVG element sized to the canonical canvas
 * (canvasW × canvasH). The renderer that consumes it is expected to
 * scale it so that the SVG's floorCornersPx align with the target
 * screen positions of the placed room.
 */
export function ProcRoomAsset({ variantId, cellsW, cellsL, width, height }: { variantId: string; cellsW: number; cellsL: number; width: number; height: number; }) {
  const Comp = ROOM_COMPONENTS[variantId];
  if (!Comp) return null;
  const canonical = canonicalFor(cellsW, cellsL);
  const [flX, flY] = canonical.floorCorners.frontLeft;
  const W = cellsW * 2;   // metres
  const L = cellsL * 2;
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${canonical.canvasW} ${canonical.canvasH}`}>
      <Defs>
        <RadialGradient id="ambient" cx="35%" cy="20%" r="120%">
          <Stop offset="0%" stopColor="#FFF6E4" stopOpacity="0.55" />
          <Stop offset="100%" stopColor="#FFF6E4" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      {/* Global ambient light patch — sells the "warm interior" mood. */}
      <Rect x={0} y={0} width={canonical.canvasW} height={canonical.canvasH} fill="url(#ambient)" opacity={0.85} />
      <Comp ox={flX} oy={flY} W={W} L={L} />
    </Svg>
  );
}
