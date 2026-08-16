#!/usr/bin/env node
/* eslint-disable */
/**
 * Hotspot Auto-Detection — final (iter 46)
 *
 * Multi-hypothesis analyzer che identifica appliance su Meshy Room Presets
 * fused-mesh. Combina segnali colore + geometria:
 *
 *   FRIDGE     = tall column (yMax > 1.55, width 60-100cm) — reliable
 *   COOKTOP    = dark counter surface (Y 0.80-1.00, bright<45, normal-up>0.85)
 *   OVEN       = dark front face @ built-in Y (0.30-0.75), normal horizontal
 *   SINK       = cavity signal (interior triangles ny<-0.5) at counter Y
 *   DISHWASHER = built-in near sink, ≠ oven — LOW confidence (often paneled)
 *
 * Ogni detezione riporta:
 *   • cluster size, extent, confidence
 *   • se cluster non ragionevole → SKIP + reason
 *
 * L'output JSON viene poi rifinito da /dev/twin-3d-hotspot-qa via overlay.
 */
const path = require('path');
const fs = require('fs');
const NPX = '/root/.npm/_npx/a6797f7ff67bb1f2/node_modules';
const { NodeIO } = require(path.join(NPX, '@gltf-transform/core'));
const sharp = require(path.join(NPX, 'sharp'));
const PRESETS_DIR = path.join(__dirname, '..', 'assets', '3d', 'presets');
const OUT_JSON = path.join(__dirname, '..', 'src', 'twin3d', 'hotspot-registry.autogen.json');

async function loadTris(name) {
  const io = new NodeIO();
  const doc = await io.read(path.join(PRESETS_DIR, `${name}.glb`));
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices()?.getArray();
  const uvs = prim.getAttribute('TEXCOORD_0').getArray();
  const texObj = prim.getMaterial().getBaseColorTexture();
  const meta = await sharp(Buffer.from(texObj.getImage())).metadata();
  const rgb = await sharp(Buffer.from(texObj.getImage())).raw().removeAlpha().toBuffer();
  const N = idx ? idx.length / 3 : pos.length / 9;
  const tris = new Array(N);
  const samp = (u, v) => {
    let uu = u - Math.floor(u), vv = v - Math.floor(v);
    const px = Math.min(meta.width - 1, Math.max(0, Math.floor(uu * meta.width)));
    const py = Math.min(meta.height - 1, Math.max(0, Math.floor(vv * meta.height)));
    const i = (py * meta.width + px) * 3;
    return [rgb[i], rgb[i + 1], rgb[i + 2]];
  };
  for (let t = 0; t < N; t++) {
    const i0 = idx ? idx[t*3] : t*3;
    const i1 = idx ? idx[t*3+1] : t*3+1;
    const i2 = idx ? idx[t*3+2] : t*3+2;
    const ax=pos[i0*3], ay=pos[i0*3+1], az=pos[i0*3+2];
    const bx=pos[i1*3], by=pos[i1*3+1], bz=pos[i1*3+2];
    const cx3=pos[i2*3], cy3=pos[i2*3+1], cz3=pos[i2*3+2];
    const cx=(ax+bx+cx3)/3, cy=(ay+by+cy3)/3, cz=(az+bz+cz3)/3;
    const e1x=bx-ax,e1y=by-ay,e1z=bz-az,e2x=cx3-ax,e2y=cy3-ay,e2z=cz3-az;
    let nx=e1y*e2z-e1z*e2y, ny=e1z*e2x-e1x*e2z, nz=e1x*e2y-e1y*e2x;
    const nlen = Math.hypot(nx,ny,nz) || 1;
    const area = 0.5 * nlen;
    nx/=nlen; ny/=nlen; nz/=nlen;
    const u=(uvs[i0*2]+uvs[i1*2]+uvs[i2*2])/3;
    const v=(uvs[i0*2+1]+uvs[i1*2+1]+uvs[i2*2+1])/3;
    const [r,g,b] = samp(u, v);
    const bright=(r+g+b)/3;
    const mx=Math.max(r,g,b), mn=Math.min(r,g,b);
    const sat = mx > 0 ? (mx - mn) / mx : 0;
    tris[t] = { cx, cy, cz, nx, ny, nz, r, g, b, bright, sat, area };
  }
  return tris;
}

function bboxOf(tris) {
  let mnx=Infinity,mny=Infinity,mnz=Infinity,mxx=-Infinity,mxy=-Infinity,mxz=-Infinity;
  for (const t of tris) {
    if (t.cx<mnx) mnx=t.cx; if (t.cx>mxx) mxx=t.cx;
    if (t.cy<mny) mny=t.cy; if (t.cy>mxy) mxy=t.cy;
    if (t.cz<mnz) mnz=t.cz; if (t.cz>mxz) mxz=t.cz;
  }
  return { min: [mnx,mny,mnz], max: [mxx,mxy,mxz] };
}

/** DBSCAN-style XZ clustering. */
function cluster(points, eps, minPts) {
  const N = points.length;
  const visited = new Uint8Array(N);
  const cid = new Int32Array(N).fill(-1);
  const grid = new Map();
  const gs = eps;
  const k = (x,z) => `${Math.floor(x/gs)}|${Math.floor(z/gs)}`;
  for (let i=0;i<N;i++){ const kk=k(points[i].x,points[i].z); if (!grid.has(kk)) grid.set(kk,[]); grid.get(kk).push(i); }
  const neighbors = (i) => {
    const kx=Math.floor(points[i].x/gs), kz=Math.floor(points[i].z/gs);
    const out=[];
    for (let dx=-1;dx<=1;dx++) for (let dz=-1;dz<=1;dz++){
      const arr = grid.get(`${kx+dx}|${kz+dz}`);
      if (!arr) continue;
      for (const j of arr){
        if (j===i) continue;
        if (Math.hypot(points[j].x-points[i].x, points[j].z-points[i].z) <= eps) out.push(j);
      }
    }
    return out;
  };
  let cur=0;
  for (let i=0;i<N;i++){
    if (visited[i]) continue;
    visited[i]=1;
    const nb = neighbors(i);
    if (nb.length < minPts) continue;
    cid[i]=cur;
    const q=[...nb];
    while(q.length){
      const j=q.pop();
      if (!visited[j]){ visited[j]=1; const n2 = neighbors(j); if (n2.length >= minPts) for (const x of n2) if (cid[x]===-1) q.push(x); }
      if (cid[j]===-1) cid[j]=cur;
    }
    cur++;
  }
  const groups=[];
  for (let c=0;c<cur;c++){ const g=[]; for (let i=0;i<N;i++) if (cid[i]===c) g.push(points[i]); if (g.length) groups.push(g); }
  return groups.sort((a,b)=>b.length-a.length);
}

function centroid(g, weightKey='area'){
  let wx=0,wy=0,wz=0,w=0;
  for (const p of g){ const ww = p[weightKey] || 1; wx+=p.x*ww; wy+=p.y*ww; wz+=p.z*ww; w+=ww; }
  return { x: wx/w, y: wy/w, z: wz/w };
}
function extent(g){
  let mnx=Infinity,mnz=Infinity,mxx=-Infinity,mxz=-Infinity;
  for (const p of g){ if (p.x<mnx) mnx=p.x; if (p.x>mxx) mxx=p.x; if (p.z<mnz) mnz=p.z; if (p.z>mxz) mxz=p.z; }
  return { w: mxx-mnx, d: mxz-mnz };
}

function analyze(name, tris) {
  console.log(`\n════ ${name} ════`);
  const bb = bboxOf(tris);
  console.log(`  bbox X[${bb.min[0].toFixed(2)}..${bb.max[0].toFixed(2)}] Z[${bb.min[2].toFixed(2)}..${bb.max[2].toFixed(2)}]`);
  const hotspots = [];
  const skipped = [];

  // ── FRIDGE: tallest column ──
  const yBins = new Map();
  for (const t of tris) {
    if (Math.abs(t.ny) > 0.4) continue; // vertical faces only
    if (t.cy < 0.30 || t.cy > 2.10) continue;
    const kx = Math.round(t.cx * 8) / 8;
    const kz = Math.round(t.cz * 8) / 8;
    const key = `${kx.toFixed(3)}|${kz.toFixed(3)}`;
    if (!yBins.has(key)) yBins.set(key, { x: kx, z: kz, ys: [], area: 0 });
    const c = yBins.get(key);
    c.ys.push(t.cy); c.area += t.area;
  }
  const tallColumns = [];
  for (const c of yBins.values()) {
    const yMin = Math.min(...c.ys), yMax = Math.max(...c.ys);
    // Fridge/pantry MUST reach floor (yMin < 0.35) AND be tall (yMax > 1.60) to distinguish from wall cabinets
    if (yMax > 1.60 && yMin < 0.35 && (yMax - yMin) > 1.40 && c.area > 0.015) {
      tallColumns.push({ x: c.x, z: c.z, y: 1.0, area: c.area, yMax });
    }
  }
  if (tallColumns.length >= 2) {
    // Cluster with 22cm eps
    const clusters = cluster(tallColumns, 0.22, 2);
    // Sort clusters by "fridge likelihood": prefer widths in [0.5, 1.1] and depth < 0.5
    const scored = clusters.map((cl) => {
      const ext = extent(cl);
      const idealW = 0.85;
      const wScore = Math.abs(ext.w - idealW) < 0.3 ? 2 : 1;
      // Prefer clusters at extreme X or Z (against wall) 
      const cen = centroid(cl);
      const wallScore = Math.max(
        Math.abs(cen.x - bb.min[0]) < 0.30 ? 1 : 0,
        Math.abs(cen.x - bb.max[0]) < 0.30 ? 1 : 0,
        Math.abs(cen.z - bb.min[2]) < 0.30 ? 1 : 0,
        Math.abs(cen.z - bb.max[2]) < 0.30 ? 1 : 0
      );
      return { cl, ext, score: cl.length * wScore + wallScore * 3 };
    });
    scored.sort((a,b) => b.score - a.score);
    const best = scored[0];
    if (!best) {
      skipped.push({ device: 'fridge', reason: `no cluster from ${tallColumns.length} tall columns` });
    } else {
    const ext = best.ext;
    if (ext.w < 1.30 && best.cl.length >= 3) {
      const c = centroid(best.cl);
      const conf = ext.w > 0.55 && ext.w < 1.05 ? 'high' : 'medium';
      hotspots.push({ id: `${name}_fridge`, deviceType: 'fridge', lx: +c.x.toFixed(3), ly: 1.00, lz: +c.z.toFixed(3), radius: 0.40, label: 'Frigo', _diag: { conf, n: best.cl.length, ext: `${ext.w.toFixed(2)}×${ext.d.toFixed(2)}` } });
      console.log(`  ✓ fridge  (${c.x.toFixed(2)}, 1.00, ${c.z.toFixed(2)})  n=${best.cl.length} ext=${ext.w.toFixed(2)}×${ext.d.toFixed(2)}  conf=${conf}`);
    } else {
      skipped.push({ device: 'fridge', reason: `cluster too big (${ext.w.toFixed(2)}m) or too small (n=${best.cl.length})` });
    }
    }
  } else {
    skipped.push({ device: 'fridge', reason: `only ${tallColumns.length} tall columns` });
  }

  // ── COOKTOP: dark top-facing surface at counter Y
  const cookCands = tris.filter((t) =>
    t.cy >= 0.80 && t.cy <= 1.00 && t.bright < 55 && t.ny > 0.80 && t.area > 0.0003
  );
  console.log(`  cooktop cands: ${cookCands.length}`);
  if (cookCands.length > 25) {
    const pts = cookCands.map((t) => ({ x: t.cx, y: t.cy, z: t.cz, area: t.area, bright: t.bright }));
    const clusters = cluster(pts, 0.14, 5);
    const filtered = clusters.map((cl) => ({ cl, ext: extent(cl), c: centroid(cl) })).filter((x) => x.ext.w > 0.20 && x.ext.w < 0.95 && x.ext.d > 0.15 && x.ext.d < 0.75);
    if (filtered.length) {
      const best = filtered[0];
      const conf = best.cl.length >= 20 ? 'high' : 'medium';
      hotspots.push({ id: `${name}_cooktop`, deviceType: 'cooktop', lx: +best.c.x.toFixed(3), ly: +best.c.y.toFixed(3), lz: +best.c.z.toFixed(3), radius: 0.28, label: 'Piano cottura', _diag: { conf, n: best.cl.length, ext: `${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}` } });
      console.log(`  ✓ cooktop (${best.c.x.toFixed(2)}, ${best.c.y.toFixed(2)}, ${best.c.z.toFixed(2)})  n=${best.cl.length} ext=${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}  conf=${conf}`);
    } else {
      skipped.push({ device: 'cooktop', reason: 'no cluster with cooktop-like extent' });
    }
  } else {
    skipped.push({ device: 'cooktop', reason: `only ${cookCands.length} dark counter tris` });
  }

  // ── SINK: cavity signal
  const sinkCands = tris.filter((t) => t.ny < -0.5 && t.cy > 0.70 && t.cy < 0.95 && t.area > 0.0002);
  console.log(`  sink cands: ${sinkCands.length}`);
  if (sinkCands.length > 20) {
    const pts = sinkCands.map((t) => ({ x: t.cx, y: t.cy, z: t.cz, area: t.area }));
    const clusters = cluster(pts, 0.16, 4);
    const filtered = clusters.map((cl) => ({ cl, ext: extent(cl), c: centroid(cl) })).filter((x) => x.ext.w > 0.15 && x.ext.w < 1.10 && x.ext.d > 0.15 && x.ext.d < 0.80);
    if (filtered.length) {
      const best = filtered[0];
      const conf = best.cl.length >= 15 && best.ext.w > 0.30 ? 'high' : 'medium';
      hotspots.push({ id: `${name}_sink`, deviceType: 'sink', lx: +best.c.x.toFixed(3), ly: 0.90, lz: +best.c.z.toFixed(3), radius: 0.28, label: 'Lavello', _diag: { conf, n: best.cl.length, ext: `${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}` } });
      console.log(`  ✓ sink    (${best.c.x.toFixed(2)}, 0.90, ${best.c.z.toFixed(2)})  n=${best.cl.length} ext=${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}  conf=${conf}`);
    } else {
      skipped.push({ device: 'sink', reason: 'no cluster with sink-like extent' });
    }
  } else {
    skipped.push({ device: 'sink', reason: `only ${sinkCands.length} cavity tris` });
  }

  // ── OVEN: dark horizontal-facing at built-in Y — with cluster far from sink & cooktop
  const ovenCands = tris.filter((t) =>
    t.cy >= 0.30 && t.cy <= 0.75 && t.bright < 60 && Math.abs(t.ny) < 0.4 && t.area > 0.0003
  );
  console.log(`  oven cands: ${ovenCands.length}`);
  if (ovenCands.length > 20) {
    const pts = ovenCands.map((t) => ({ x: t.cx, y: t.cy, z: t.cz, area: t.area }));
    const clusters = cluster(pts, 0.18, 5);
    const cookHs = hotspots.find((h) => h.deviceType === 'cooktop');
    const filtered = clusters.map((cl) => ({ cl, ext: extent(cl), c: centroid(cl) })).filter((x) => {
      if (!(x.ext.w > 0.25 && x.ext.w < 0.90)) return false;
      // OK to be under cooktop (range unit), so don't exclude by XZ. Just check reasonable size.
      return true;
    });
    if (filtered.length) {
      const best = filtered[0];
      const conf = best.cl.length >= 25 ? 'high' : 'medium';
      hotspots.push({ id: `${name}_oven`, deviceType: 'oven', lx: +best.c.x.toFixed(3), ly: 0.45, lz: +best.c.z.toFixed(3), radius: 0.28, label: 'Forno', _diag: { conf, n: best.cl.length, ext: `${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}` } });
      console.log(`  ✓ oven    (${best.c.x.toFixed(2)}, 0.45, ${best.c.z.toFixed(2)})  n=${best.cl.length} ext=${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}  conf=${conf}`);
    } else {
      skipped.push({ device: 'oven', reason: 'no cluster with oven-like extent' });
    }
  } else {
    skipped.push({ device: 'oven', reason: `only ${ovenCands.length} dark built-in tris` });
  }

  // ── DISHWASHER: rarely identifiable (usually paneled to match cabinets)
  // Only detect if there's a distinctly METALLIC front @ built-in Y, near sink, low saturation
  const sinkH = hotspots.find((h) => h.deviceType === 'sink');
  if (sinkH) {
    const dwCands = tris.filter((t) =>
      t.cy >= 0.30 && t.cy <= 0.75 && Math.abs(t.ny) < 0.4 &&
      t.bright > 90 && t.bright < 180 && t.sat < 0.12 && t.area > 0.0003 &&
      Math.hypot(t.cx - sinkH.lx, t.cz - sinkH.lz) < 1.0 && Math.hypot(t.cx - sinkH.lx, t.cz - sinkH.lz) > 0.30
    );
    console.log(`  dw cands (metallic, near sink): ${dwCands.length}`);
    if (dwCands.length > 25) {
      const pts = dwCands.map((t) => ({ x: t.cx, y: t.cy, z: t.cz, area: t.area }));
      const clusters = cluster(pts, 0.15, 5);
      const ovenHs = hotspots.find((h) => h.deviceType === 'oven');
      const filtered = clusters.map((cl) => ({ cl, ext: extent(cl), c: centroid(cl) })).filter((x) => {
        if (!(x.ext.w > 0.25 && x.ext.w < 0.85)) return false;
        if (ovenHs && Math.hypot(x.c.x - ovenHs.lx, x.c.z - ovenHs.lz) < 0.30) return false;
        return true;
      });
      if (filtered.length) {
        const best = filtered[0];
        hotspots.push({ id: `${name}_dishwasher`, deviceType: 'dishwasher', lx: +best.c.x.toFixed(3), ly: 0.45, lz: +best.c.z.toFixed(3), radius: 0.28, label: 'Lavastoviglie', _diag: { conf: 'low', n: best.cl.length, ext: `${best.ext.w.toFixed(2)}×${best.ext.d.toFixed(2)}`, note: 'metallic front near sink' } });
        console.log(`  ✓ dishwash (${best.c.x.toFixed(2)}, 0.45, ${best.c.z.toFixed(2)})  n=${best.cl.length}  conf=low`);
      } else {
        skipped.push({ device: 'dishwasher', reason: 'no metallic cluster near sink' });
      }
    } else {
      skipped.push({ device: 'dishwasher', reason: `only ${dwCands.length} metallic candidates — likely paneled` });
    }
  } else {
    skipped.push({ device: 'dishwasher', reason: 'sink not detected — cannot infer position' });
  }

  return { presetId: name, bbox: bb, hotspots, skipped };
}

(async () => {
  const out = { generatedAt: new Date().toISOString(), presets: {} };
  for (const name of ['kitchen_01', 'kitchen_02', 'kitchen_03', 'kitchen_04']) {
    try {
      const tris = await loadTris(name);
      out.presets[name] = analyze(name, tris);
    } catch (e) {
      console.error(`  ✗ ${name}: ${e.message}\n${e.stack}`);
      out.presets[name] = { error: e.message };
    }
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));
  console.log(`\n✅ ${OUT_JSON}`);
  console.log('\n════ SUMMARY ════');
  for (const [name, r] of Object.entries(out.presets)) {
    console.log(`\n${name}: found=${r.hotspots?.length || 0}/5`);
    for (const h of r.hotspots || []) console.log(`   ✓ ${h.deviceType.padEnd(11)} (${h.lx.toFixed(2)}, ${h.ly.toFixed(2)}, ${h.lz.toFixed(2)})  ext=${h._diag.ext || 'n/a'}  conf=${h._diag.conf}`);
    for (const s of r.skipped || []) console.log(`   ✗ ${s.device.padEnd(11)}  → ${s.reason}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
