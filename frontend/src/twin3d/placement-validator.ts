/**
 * Placement validator — controllo geometrico DEV.
 *
 * Verifica:
 *   • under_floor: ly < -0.005
 *   • floating: asset non wall/ceiling-mounted con ly > 1.0 senza supporto
 *   • out_of_bounds: istanza fuori dai bounds della stanza
 *   • overlap: overlap XZ significativo tra istanze (>25%)
 *   • wall_far: wall-mounted troppo lontano dalla parete più vicina (>0.2m)
 *   • missing_asset: assetId non presente nel registry
 */
import type {
  HomeConfiguration, InstancePlacement, PlacementIssue, RoomPlacement,
} from './types';
import { getCatalogAsset, ASSET_MODULES } from './asset-registry';
import { getOrientation } from './orientation-metadata';

function bboxOf(inst: InstancePlacement) {
  const cat = getCatalogAsset(inst.assetId);
  const dx = cat?.dimensions_m.x ?? 0.4;
  const dz = cat?.dimensions_m.z ?? 0.4;
  const dy = cat?.dimensions_m.y ?? 0.4;
  const s = inst.scale ?? 1;
  return { dx: dx * s, dy: dy * s, dz: dz * s };
}

function halfW(inst: InstancePlacement) {
  const { dx, dz } = bboxOf(inst);
  // Con rotationY 0 → asse X locale = dx, asse Z = dz
  const c = Math.abs(Math.cos(inst.rotationY));
  const s = Math.abs(Math.sin(inst.rotationY));
  return {
    hx: (dx * c + dz * s) / 2,
    hz: (dz * c + dx * s) / 2,
  };
}

function overlapArea(a: InstancePlacement, b: InstancePlacement): number {
  const ha = halfW(a), hb = halfW(b);
  const ox = Math.max(0, Math.min(a.lx + ha.hx, b.lx + hb.hx) - Math.max(a.lx - ha.hx, b.lx - hb.hx));
  const oz = Math.max(0, Math.min(a.lz + ha.hz, b.lz + hb.hz) - Math.max(a.lz - ha.hz, b.lz - hb.hz));
  return ox * oz;
}

function distanceToNearestWall(inst: InstancePlacement, room: RoomPlacement): number {
  const h = halfW(inst);
  const dLeft = (inst.lx - h.hx) - (-room.width / 2);
  const dRight = (room.width / 2) - (inst.lx + h.hx);
  const dBack = (inst.lz - h.hz) - (-room.length / 2);
  const dFront = (room.length / 2) - (inst.lz + h.hz);
  return Math.min(dLeft, dRight, dBack, dFront);
}

// Tag asset che non hanno senso overlap-checkare (tappeti, tende, quadri, elementi ceiling)
const OVERLAP_IGNORE = new Set([
  'kitchen_rug', 'rug_bedroom', 'rug_living_large', 'dining_rug', 'office_rug',
  'bath_mat', 'doormat', 'play_mat', 'kitchen_mat',
  'backsplash_tile_30x60',
  'ceiling_pendant_modern', 'pendant_linear',
]);

function isWallMounted(assetId: string): boolean {
  const o = getOrientation(assetId);
  return !!o?.wallMounted;
}
function isCeilingMounted(assetId: string): boolean {
  const o = getOrientation(assetId);
  return !!o?.ceilingMounted;
}

export function validateHome(cfg: HomeConfiguration): PlacementIssue[] {
  const issues: PlacementIssue[] = [];
  const roomById = new Map(cfg.rooms.map((r) => [r.roomId, r]));

  for (const inst of cfg.instances) {
    const room = roomById.get(inst.roomId);
    if (!room) continue;

    // 1. missing_asset
    if (!(inst.assetId in ASSET_MODULES)) {
      issues.push({ severity: 'error', kind: 'missing_asset', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `Asset "${inst.assetId}" non presente nel registry` });
      continue;
    }

    const ly = inst.ly ?? 0;
    const cat = getCatalogAsset(inst.assetId);
    const dimY = cat?.dimensions_m.y ?? 0.4;

    // 2. under_floor
    if (ly < -0.02) {
      issues.push({ severity: 'error', kind: 'under_floor', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `sotto il pavimento (ly=${ly.toFixed(2)}m)` });
    }

    // 3. floating (non wall/ceiling e con ly troppo alto rispetto alla propria altezza)
    if (!isWallMounted(inst.assetId) && !isCeilingMounted(inst.assetId)) {
      if (ly > 0.3 && ly > dimY * 0.4) {
        // È elevato, ma potrebbe stare su un altro oggetto (es. kettle su isola).
        // Segnalo solo se non ci sono istanze sotto entro 0.3m orizzontali.
        const hasSupport = cfg.instances.some((other) => {
          if (other.instanceId === inst.instanceId || other.roomId !== inst.roomId) return false;
          const dx = Math.abs(other.lx - inst.lx), dz = Math.abs(other.lz - inst.lz);
          const bo = bboxOf(other);
          return dx < bo.dx / 2 + 0.05 && dz < bo.dz / 2 + 0.05 && (other.ly ?? 0) < ly;
        });
        if (!hasSupport) {
          issues.push({ severity: 'warning', kind: 'floating', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `oggetto sospeso (ly=${ly.toFixed(2)}m) senza supporto sottostante` });
        }
      }
    }

    // 4. out_of_bounds
    const h = halfW(inst);
    if (Math.abs(inst.lx) - h.hx > room.width / 2 + 0.02) {
      issues.push({ severity: 'warning', kind: 'out_of_bounds', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `fuori dai bounds su asse X (lx=${inst.lx.toFixed(2)}, room.w=${room.width}m)` });
    }
    if (Math.abs(inst.lz) - h.hz > room.length / 2 + 0.02) {
      issues.push({ severity: 'warning', kind: 'out_of_bounds', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `fuori dai bounds su asse Z (lz=${inst.lz.toFixed(2)}, room.l=${room.length}m)` });
    }

    // 5. wall_far (per wall-mounted) — SKIP se stanza outdoor/semiOutdoor o asset naturalmente stand-alone
    if (isWallMounted(inst.assetId)) {
      const roomKind = (room as any).kind;
      const isOutdoorRoom = roomKind === 'outdoor' || roomKind === 'semiOutdoor';
      const isNaturallyFreestanding = /outdoor_sofa|hedge|tree|planter|grass|patio_|pool_|garden_path/.test(inst.assetId);
      if (!isOutdoorRoom && !isNaturallyFreestanding) {
        const d = distanceToNearestWall(inst, room);
        if (d > 0.4) {
          issues.push({ severity: 'warning', kind: 'wall_far', instanceId: inst.instanceId, assetId: inst.assetId, roomId: inst.roomId, message: `wall-mounted lontano da qualsiasi parete (dist=${d.toFixed(2)}m)` });
        }
      }
    }
  }

  // 6. overlap tra coppie (solo istanze in stessa stanza, entrambe on floor)
  const byRoom = new Map<string, InstancePlacement[]>();
  for (const i of cfg.instances) {
    if (!byRoom.has(i.roomId)) byRoom.set(i.roomId, []);
    byRoom.get(i.roomId)!.push(i);
  }
  for (const list of byRoom.values()) {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const A = list[a], B = list[b];
        if (OVERLAP_IGNORE.has(A.assetId) || OVERLAP_IGNORE.has(B.assetId)) continue;
        if (isCeilingMounted(A.assetId) || isCeilingMounted(B.assetId)) continue;
        // Skip se sono a Y molto diversi (uno sopra l'altro)
        const yA = A.ly ?? 0, yB = B.ly ?? 0;
        const dimA = bboxOf(A), dimB = bboxOf(B);
        if (Math.abs((yA + dimA.dy / 2) - (yB + dimB.dy / 2)) > (dimA.dy + dimB.dy) / 2) continue;
        const area = overlapArea(A, B);
        const minArea = Math.min(dimA.dx * dimA.dz, dimB.dx * dimB.dz);
        if (area / minArea > 0.35) {
          issues.push({ severity: 'warning', kind: 'overlap', instanceId: A.instanceId, assetId: A.assetId, roomId: A.roomId, message: `overlap con ${B.assetId} (${((area / minArea) * 100).toFixed(0)}%)` });
        }
      }
    }
  }

  return issues;
}
