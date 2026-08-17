/**
 * Marker Texture Cache — genera CanvasTexture premium per Device Marker (iter 49)
 *
 * Bake icona SVG-like + label testuale su canvas HTML → THREE.CanvasTexture.
 * Vantaggi vs drei/Text:
 *   • Nessun async font loading (no troika-three-text)
 *   • Rendering premium consistent (font system native, sub-pixel AA)
 *   • Texture riutilizzata (cache) per marker con stesso label+color+status
 *   • Peso rendering: 1 quad texturato invece di N mesh + text glyphs
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as THREE from 'three';
import type { DeviceType } from './device-anchors';

// Unicode symbols (line-icon style, render bene su qualsiasi font)
const DEVICE_GLYPH: Record<DeviceType, string> = {
  fridge:         '❄',
  oven:           '◐',
  cooktop:        '⊚',
  dishwasher:     '◈',
  sink:           '⊘',
  microwave:      '⏻',
  coffee_machine: '☕',
  hood:           '≋',
  washer:         '◉',
  dryer:          '⌘',
  tv:             '▭',
  ac:             '❆',
  sofa:           '⌒',
  bed:            '⌚',
  wardrobe:       '▤',
  dresser:        '▣',
  dining_table:   '□',
  chandelier:     '✷',
  radiator:       '≡',
  shower:         '⊛',
  toilet:         '◯',
  boiler:         '⌬',
};

const DEVICE_COLOR: Record<DeviceType, string> = {
  fridge:         '#2E86DE',
  oven:           '#E17055',
  cooktop:        '#D14060',
  dishwasher:     '#00B894',
  sink:           '#0984E3',
  microwave:      '#6C5CE7',
  coffee_machine: '#8B6F47',
  hood:           '#7F8C8D',
  washer:         '#00CEC9',
  dryer:          '#FDCB6E',
  tv:             '#2D3436',
  ac:             '#74B9FF',
  sofa:           '#A29BFE',
  bed:            '#FF7675',
  wardrobe:       '#795548',
  dresser:        '#8D6E63',
  dining_table:   '#D4A574',
  chandelier:     '#F1C40F',
  radiator:       '#E67E22',
  shower:         '#3498DB',
  toilet:         '#95A5A6',
  boiler:         '#C0392B',
};

export interface MarkerTextureOpts {
  deviceType: DeviceType;
  label: string;
  urgency: 'none' | 'warning' | 'overdue';
}

const CACHE = new Map<string, THREE.Texture>();

/** Create a canvas-baked marker texture. Aspect 4:1 (wide pill). */
export function getMarkerTexture(opts: MarkerTextureOpts): { texture: THREE.Texture; aspect: number } {
  const key = `${opts.deviceType}|${opts.label}|${opts.urgency}`;
  const cached = CACHE.get(key);
  const aspect = 4.0; // 4:1 pill

  if (cached) return { texture: cached, aspect };

  // Canvas resolution: high dpi for premium look
  const W = 512;
  const H = 128;

  // Some RN environments may not expose OffscreenCanvas; guard.
  const doc: any = (globalThis as any).document;
  if (!doc || typeof doc.createElement !== 'function') {
    // Fallback: return a 1x1 transparent texture (marker will still be tappable, just not visible)
    const dt = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
    dt.needsUpdate = true;
    return { texture: dt, aspect };
  }
  const canvas = doc.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const dt = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
    dt.needsUpdate = true;
    return { texture: dt, aspect };
  }

  const color = DEVICE_COLOR[opts.deviceType] ?? '#248A59';
  const glyph = DEVICE_GLYPH[opts.deviceType] ?? '●';

  // Clear
  ctx.clearRect(0, 0, W, H);

  // ── Pill background (rounded rect, dark glass) ──
  const pillPad = 6;
  const pillH = H - pillPad * 2;
  const pillW = W - pillPad * 2;
  const radius = pillH / 2;
  ctx.fillStyle = 'rgba(15, 22, 20, 0.88)';
  roundRect(ctx, pillPad, pillPad, pillW, pillH, radius);
  ctx.fill();

  // Subtle top highlight (glass)
  const grd = ctx.createLinearGradient(0, pillPad, 0, pillPad + pillH * 0.5);
  grd.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
  grd.addColorStop(1, 'rgba(255, 255, 255, 0.00)');
  ctx.fillStyle = grd;
  roundRect(ctx, pillPad, pillPad, pillW, pillH * 0.5, radius);
  ctx.fill();

  // Border 1px light
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, pillPad + 0.5, pillPad + 0.5, pillW - 1, pillH - 1, radius);
  ctx.stroke();

  // ── Colored icon circle (left) ──
  const iconR = pillH * 0.38;
  const iconCx = pillPad + iconR + 8;
  const iconCy = H / 2;
  // Outer glow ring
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
  ctx.fill();
  // Inner subtle shine
  ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.beginPath();
  ctx.arc(iconCx - iconR * 0.2, iconCy - iconR * 0.35, iconR * 0.55, 0, Math.PI * 2);
  ctx.fill();
  // Glyph
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.floor(iconR * 1.2)}px -apple-system, "Segoe UI Symbol", "Apple Symbols", "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, iconCx, iconCy + 2);

  // ── Label (right, white bold) ──
  const labelX = iconCx + iconR + 14;
  const labelMaxW = pillPad + pillW - labelX - 18;
  ctx.fillStyle = '#F0EDE3';
  ctx.font = `600 ${Math.floor(pillH * 0.42)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const truncated = truncateText(ctx, opts.label, labelMaxW);
  ctx.fillText(truncated, labelX, H / 2 + 2);

  // ── Urgency badge (top-right) ──
  if (opts.urgency !== 'none') {
    const badgeColor = opts.urgency === 'overdue' ? '#E74C3C' : '#F39C12';
    const badgeR = pillH * 0.22;
    const badgeCx = pillPad + pillW - badgeR - 6;
    const badgeCy = pillPad + badgeR + 4;
    // White halo
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(badgeCx, badgeCy, badgeR + 2, 0, Math.PI * 2);
    ctx.fill();
    // Colored dot
    ctx.fillStyle = badgeColor;
    ctx.beginPath();
    ctx.arc(badgeCx, badgeCy, badgeR, 0, Math.PI * 2);
    ctx.fill();
    // Optional exclamation inside for overdue
    if (opts.urgency === 'overdue') {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.floor(badgeR * 1.4)}px -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', badgeCx, badgeCy + 1);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  (texture as any).colorSpace = (THREE as any).SRGBColorSpace ?? undefined;
  texture.needsUpdate = true;

  CACHE.set(key, texture);
  return { texture, aspect };
}

function roundRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, Math.min(w, h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function truncateText(ctx: any, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = ((lo + hi) >> 1) + 1;
    const s = text.slice(0, mid) + '…';
    if (ctx.measureText(s).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + '…';
}
