#!/usr/bin/env node
/**
 * Batch 2 GLB inspector — pure JSON chunk parser, no deps.
 * GLB stores POSITION accessors with min/max already computed → we can read the
 * overall bbox and tri count without loading any binary buffers.
 */
const fs = require('fs');
const path = require('path');

const PRESETS_DIR = path.resolve(__dirname, '..', 'assets', '3d', 'presets');
const BATCH2 = ['kids_bedroom_01', 'kids_bedroom_02', 'kids_bedroom_03', 'kitchen_05', 'bedroom_03'];

function readGLBJson(fp) {
  const buf = fs.readFileSync(fp);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546C67) throw new Error('Not a GLB: ' + fp);
  const jsonLen = buf.readUInt32LE(12);
  const jsonStr = buf.slice(20, 20 + jsonLen).toString('utf8');
  return { json: JSON.parse(jsonStr), size: buf.length };
}

function multiplyMat4Point(m, p) {
  // column-major mat4 * vec3 (w=1)
  const [x, y, z] = p;
  return [
    m[0]*x + m[4]*y + m[8]*z + m[12],
    m[1]*x + m[5]*y + m[9]*z + m[13],
    m[2]*x + m[6]*y + m[10]*z + m[14],
  ];
}
function identity() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
function multiplyMat4(a, b) {
  const out = new Array(16);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k*4+j] * b[i*4+k];
      out[i*4+j] = s;
    }
  return out;
}
function trs(t, r, s) {
  // t: [x,y,z], r: quat [x,y,z,w], s: [x,y,z]
  const [x,y,z,w] = r;
  const x2=x+x, y2=y+y, z2=z+z;
  const xx=x*x2, xy=x*y2, xz=x*z2;
  const yy=y*y2, yz=y*z2, zz=z*z2;
  const wx=w*x2, wy=w*y2, wz=w*z2;
  const sx=s[0], sy=s[1], sz=s[2];
  const m = new Array(16);
  m[0]=(1-(yy+zz))*sx; m[1]=(xy+wz)*sx;    m[2]=(xz-wy)*sx;    m[3]=0;
  m[4]=(xy-wz)*sy;    m[5]=(1-(xx+zz))*sy; m[6]=(yz+wx)*sy;    m[7]=0;
  m[8]=(xz+wy)*sz;    m[9]=(yz-wx)*sz;     m[10]=(1-(xx+yy))*sz;m[11]=0;
  m[12]=t[0];         m[13]=t[1];          m[14]=t[2];          m[15]=1;
  return m;
}

// Dequantization factor for normalized component types (KHR_mesh_quantization).
// componentType: 5120=BYTE, 5121=UBYTE, 5122=SHORT, 5123=USHORT
function dequantize(v, componentType, normalized) {
  if (!normalized) return v;
  switch (componentType) {
    case 5120: return Math.max(v / 127, -1);
    case 5121: return v / 255;
    case 5122: return Math.max(v / 32767, -1);
    case 5123: return v / 65535;
    default: return v;
  }
}
function collectMeshWorldBBox(gltf) {
  const bbox = { min: [Infinity,Infinity,Infinity], max: [-Infinity,-Infinity,-Infinity] };
  let tris = 0;

  const meshBBoxes = [];
  for (let mi = 0; mi < (gltf.meshes || []).length; mi++) {
    const mesh = gltf.meshes[mi];
    const mb = { min: [Infinity,Infinity,Infinity], max: [-Infinity,-Infinity,-Infinity], tris: 0 };
    for (const prim of mesh.primitives || []) {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      if (posAcc?.min && posAcc?.max) {
        const ct = posAcc.componentType;
        const norm = !!posAcc.normalized;
        for (let i = 0; i < 3; i++) {
          const mn = dequantize(posAcc.min[i], ct, norm);
          const mx = dequantize(posAcc.max[i], ct, norm);
          if (mn < mb.min[i]) mb.min[i] = mn;
          if (mx > mb.max[i]) mb.max[i] = mx;
        }
      }
      if (prim.indices != null) mb.tris += gltf.accessors[prim.indices].count / 3;
      else if (posAcc) mb.tris += posAcc.count / 3;
    }
    meshBBoxes[mi] = mb;
    tris += mb.tris;
  }

  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const roots = scene?.nodes || [];

  function walk(nodeIdx, parentMat) {
    const n = gltf.nodes[nodeIdx];
    let local;
    if (n.matrix) local = n.matrix;
    else {
      const t = n.translation || [0,0,0];
      const r = n.rotation || [0,0,0,1];
      const s = n.scale || [1,1,1];
      local = trs(t, r, s);
    }
    const world = multiplyMat4(parentMat, local);

    if (n.mesh != null) {
      const mb = meshBBoxes[n.mesh];
      if (Number.isFinite(mb.min[0])) {
        // 8 corners
        const corners = [
          [mb.min[0], mb.min[1], mb.min[2]],
          [mb.max[0], mb.min[1], mb.min[2]],
          [mb.min[0], mb.max[1], mb.min[2]],
          [mb.min[0], mb.min[1], mb.max[2]],
          [mb.max[0], mb.max[1], mb.min[2]],
          [mb.max[0], mb.min[1], mb.max[2]],
          [mb.min[0], mb.max[1], mb.max[2]],
          [mb.max[0], mb.max[1], mb.max[2]],
        ];
        for (const c of corners) {
          const wp = multiplyMat4Point(world, c);
          for (let i = 0; i < 3; i++) {
            if (wp[i] < bbox.min[i]) bbox.min[i] = wp[i];
            if (wp[i] > bbox.max[i]) bbox.max[i] = wp[i];
          }
        }
      }
    }
    for (const c of (n.children || [])) walk(c, world);
  }
  for (const r of roots) walk(r, identity());
  return { bbox, tris: Math.round(tris) };
}

function pbrCheck(gltf) {
  let base = false, normal = false, mr = false;
  for (const m of gltf.materials || []) {
    if (m.pbrMetallicRoughness?.baseColorTexture) base = true;
    if (m.pbrMetallicRoughness?.metallicRoughnessTexture) mr = true;
    if (m.normalTexture) normal = true;
  }
  return { base, normal, mr };
}

console.log('\n═══════════════ BATCH 2 GLB INSPECTION ═══════════════\n');
const results = {};
for (const id of BATCH2) {
  results[id] = {};
  for (const lod of ['', '_lod1', '_lod2']) {
    const fp = path.join(PRESETS_DIR, `${id}${lod}.glb`);
    if (!fs.existsSync(fp)) { console.log(`  MISSING: ${id}${lod}.glb`); continue; }
    const { json, size } = readGLBJson(fp);
    const { bbox, tris } = collectMeshWorldBBox(json);
    const pbr = pbrCheck(json);
    results[id][(lod || '_lod0')] = {
      tris, sizeMB: +(size / (1024*1024)).toFixed(2),
      bbox: {
        min: bbox.min.map(v => +v.toFixed(3)),
        max: bbox.max.map(v => +v.toFixed(3)),
      },
      pbr,
    };
  }
  const l0 = results[id]._lod0;
  const l1 = results[id]._lod1;
  const l2 = results[id]._lod2;
  const sizeX = (l0.bbox.max[0]-l0.bbox.min[0]).toFixed(2);
  const sizeY = (l0.bbox.max[1]-l0.bbox.min[1]).toFixed(2);
  const sizeZ = (l0.bbox.max[2]-l0.bbox.min[2]).toFixed(2);
  console.log(`─ ${id}`);
  console.log(`  bbox[LOD0]  min=${JSON.stringify(l0.bbox.min)}  max=${JSON.stringify(l0.bbox.max)}`);
  console.log(`  size XYZ    = ${sizeX} × ${sizeY} × ${sizeZ} m`);
  console.log(`  maxY(LOD0)  = ${l0.bbox.max[1].toFixed(3)}m  vs  STANDARD=2.70m  →  ${l0.bbox.max[1] > 2.7 ? 'EXCEEDS ⚠️' : 'FITS ✓'}`);
  console.log(`  tris LOD0/1/2 = ${l0.tris} / ${l1?.tris ?? '-'} / ${l2?.tris ?? '-'}`);
  console.log(`  MB   LOD0/1/2 = ${l0.sizeMB} / ${l1?.sizeMB ?? '-'} / ${l2?.sizeMB ?? '-'}`);
  console.log(`  PBR LOD0 = base:${l0.pbr.base} normal:${l0.pbr.normal} mr:${l0.pbr.mr}`);
  console.log('');
}
fs.writeFileSync(path.join(__dirname, 'batch2_inspection.json'), JSON.stringify(results, null, 2));
console.log('✓ Saved scripts/batch2_inspection.json');
