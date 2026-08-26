/**
 * HomeConfiguration persistence layer — Digital Twin V2 (Session 3, June 2026).
 *
 * Responsibilities:
 *   • Local cache in AsyncStorage (authoritative for offline use).
 *   • Sync to backend via /api/twin/home.
 *   • Optimistic write model: user always sees their edits immediately.
 *   • Conflict handling: last-write-wins BUT never overwrite a local config
 *     that still has `pendingSync: true` without first attempting to push it.
 *     If the server is newer AND pendingSync=true, we push our local version
 *     (bumping baseRevision manually to force server accept) OR — if the
 *     server rejects with 409 — we KEEP a backup and adopt the server copy.
 *
 * Storage keys:
 *   twin_v2_home_config_v2   → current HomeConfig (with meta)
 *   twin_v2_home_config_bkp  → most recent backup (before conflict resolution)
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RoomPlacement } from './types';
import { api } from '@/src/api';

const STORAGE_KEY_V2 = 'twin_v2_home_config_v2';
const STORAGE_KEY_V1 = 'twin_v2_home_config_v1';   // legacy (S2)
const STORAGE_KEY_BACKUP = 'twin_v2_home_config_bkp';

export interface UserRoom {
  roomId: string;
  presetId: string;
  displayName: string;
  floor: number;
  /**
   * OPTIONAL link to a HomeTPM `Room.id` (from the production /api/rooms).
   * When set, `fetchAppliancesForRoom` uses this instead of `roomId` so the
   * Twin's synthetic UUIDs never leak into the appliances query.
   * (S6, June 2026.)
   */
  linkedRoomId?: string;
}

/** Local-only meta. Never sent to the backend. */
export interface SyncMeta {
  pendingSync: boolean;
  /** Server-authoritative revision we last observed (0 = never synced). */
  revision: number;
  /** Server-authoritative updatedAt we last observed (nullable pre-sync). */
  serverUpdatedAt: string | null;
  /** Last time we successfully pushed to backend. */
  lastSyncedAt: string | null;
  /** Last sync error message (for UX badge). */
  lastSyncError: string | null;
}

export interface HomeConfig {
  homeName: string;
  floorCount: number;
  /**
   * Custom labels per floor index (0..floorCount-1). If empty/missing, the
   * UI falls back to defaults ("Piano terra", "Piano 1", …). Kept in the
   * server payload so labels sync across devices.
   */
  floorLabels?: string[];
  rooms: UserRoom[];
  placements?: RoomPlacement[];
  createdAt: string;
  /** Local updatedAt (device clock, only used as tie-breaker before first sync). */
  updatedAt: string;
  /**
   * BLOCK 2 · v1 = legacy (width/length on RoomPlacement).
   * v2 = adds `Room.footprint` as authoritative architectural dimension.
   * Migration is deterministic (v1.width → v2.footprint.width) with backup.
   */
  schemaVersion: 1 | 2;
  /** Present ONLY on the local record — stripped before sending to backend. */
  _meta?: SyncMeta;
}

const STORAGE_KEY_V1_TO_V2_BACKUP = 'twin_v2_home_config_pre_v2_backup';

/**
 * BLOCK 2 · Deterministic v1 → v2 migration.
 * • Preserves all rooms, presets, positions, rotations, floors.
 * • Copies RoomPlacement.width/length INTO placement.footprint (rectangular).
 * • Does NOT re-derive dimensions from the GLB bbox — the existing config
 *   is preserved bit-for-bit as it appeared to the user in v1.
 * • Writes a one-time backup of the v1 snapshot before touching AsyncStorage.
 */
function migrateV1toV2(v1: HomeConfig): HomeConfig {
  const migratedPlacements: RoomPlacement[] | undefined = v1.placements?.map((p) => ({
    ...p,
    footprint: p.footprint ?? { kind: 'rect' as const, width: p.width, length: p.length },
  }));
  return {
    ...v1,
    placements: migratedPlacements,
    schemaVersion: 2,
  };
}

async function backupV1Snapshot(v1: HomeConfig): Promise<void> {
  try {
    const existing = await AsyncStorage.getItem(STORAGE_KEY_V1_TO_V2_BACKUP);
    if (existing) return; // one-time only
    await AsyncStorage.setItem(
      STORAGE_KEY_V1_TO_V2_BACKUP,
      JSON.stringify({ ...v1, backedUpAt: nowIso() }),
    );
  } catch { /* backup best-effort */ }
}

// ── Basic helpers ───────────────────────────────────────────────────────
function nowIso(): string { return new Date().toISOString(); }

function defaultMeta(): SyncMeta {
  return {
    pendingSync: false,
    revision: 0,
    serverUpdatedAt: null,
    lastSyncedAt: null,
    lastSyncError: null,
  };
}

export function emptyConfig(): HomeConfig {
  const now = nowIso();
  return {
    homeName: 'Casa mia',
    floorCount: 1,
    rooms: [],
    createdAt: now,
    updatedAt: now,
    schemaVersion: 2,
    _meta: defaultMeta(),
  };
}

function stripMeta(cfg: HomeConfig) {
  const { _meta, createdAt, updatedAt, ...rest } = cfg as any;
  // We only send fields the server owns (or accepts). It ignores updatedAt/createdAt.
  return {
    homeName: rest.homeName,
    floorCount: rest.floorCount,
    floorLabels: rest.floorLabels || [],
    rooms: rest.rooms || [],
    placements: rest.placements ?? null,
    schemaVersion: rest.schemaVersion || 2,
  };
}

/** Default label for a floor index (Italian). Used when floorLabels[idx] is empty. */
export function defaultFloorLabel(idx: number): string {
  if (idx === 0) return 'Piano terra';
  return `Piano ${idx}`;
}

export function floorLabelFor(cfg: HomeConfig, idx: number): string {
  const custom = cfg.floorLabels?.[idx]?.trim();
  return custom && custom.length > 0 ? custom : defaultFloorLabel(idx);
}

/**
 * Merge a server config response into a local HomeConfig shape.
 * The server response omits _meta; we inject a fresh one.
 */
function fromServer(serverCfg: any): HomeConfig {
  const raw: HomeConfig = {
    homeName: serverCfg.homeName,
    floorCount: serverCfg.floorCount,
    floorLabels: serverCfg.floorLabels || [],
    rooms: serverCfg.rooms || [],
    placements: serverCfg.placements || undefined,
    createdAt: serverCfg.createdAt,
    updatedAt: serverCfg.updatedAt,
    schemaVersion: (serverCfg.schemaVersion === 2 ? 2 : 1) as 1 | 2,
    _meta: {
      pendingSync: false,
      revision: Number(serverCfg.revision || 0),
      serverUpdatedAt: serverCfg.updatedAt || null,
      lastSyncedAt: nowIso(),
      lastSyncError: null,
    },
  };
  // BLOCK 2 · Auto-upgrade v1 server payload to v2 locally (server-side
  // migration is a separate roadmap; local upgrade is idempotent and safe).
  if (raw.schemaVersion === 1) {
    return { ...migrateV1toV2(raw), _meta: raw._meta };
  }
  return raw;
}

// ── AsyncStorage IO ─────────────────────────────────────────────────────
export async function loadHomeConfig(): Promise<HomeConfig | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_V2);
    if (raw) {
      const parsed = JSON.parse(raw) as HomeConfig;
      if (parsed?.schemaVersion === 1) {
        // BLOCK 2 · in-place v1 → v2 upgrade with backup
        await backupV1Snapshot(parsed);
        const migrated = migrateV1toV2(parsed);
        if (!migrated._meta) migrated._meta = defaultMeta();
        await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(migrated));
        return migrated;
      }
      if (parsed?.schemaVersion === 2) {
        if (!parsed._meta) parsed._meta = defaultMeta();
        return parsed;
      }
    }
    // Migrate v1 (S2) → v2 (S3) by attaching a default sync-meta with
    // pendingSync=true so first launch after S3 pushes existing data.
    // (this is legacy S2→S3, kept for backward compat, still v1 schema)
    const legacy = await AsyncStorage.getItem(STORAGE_KEY_V1);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy) as HomeConfig;
      if (parsedLegacy?.schemaVersion === 1) {
        parsedLegacy._meta = { ...defaultMeta(), pendingSync: true };
        // Now upgrade schema v1 → v2 (Block 2)
        await backupV1Snapshot(parsedLegacy);
        const migrated = migrateV1toV2(parsedLegacy);
        await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(migrated));
        return migrated;
      }
    }
    return null;
  } catch { return null; }
}

export async function saveHomeConfigLocal(cfg: HomeConfig): Promise<HomeConfig> {
  const merged: HomeConfig = {
    ...cfg,
    updatedAt: nowIso(),
    schemaVersion: 2,
    _meta: { ...(cfg._meta || defaultMeta()), pendingSync: true, lastSyncError: null },
  };
  await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(merged));
  return merged;
}

export async function clearHomeConfig(): Promise<void> {
  await AsyncStorage.multiRemove([STORAGE_KEY_V2, STORAGE_KEY_V1, STORAGE_KEY_BACKUP]);
}

export async function getBackupConfig(): Promise<HomeConfig | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY_BACKUP);
    return raw ? (JSON.parse(raw) as HomeConfig) : null;
  } catch { return null; }
}

async function writeBackup(cfg: HomeConfig): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY_BACKUP, JSON.stringify({ ...cfg, backedUpAt: nowIso() }));
}

// ── Backend sync ────────────────────────────────────────────────────────
export type SyncOutcome =
  | { status: 'ok'; config: HomeConfig }
  | { status: 'created_local_only'; config: HomeConfig } // no server-side yet
  | { status: 'offline'; config: HomeConfig; error: string }
  | { status: 'conflict_resolved'; config: HomeConfig; backup: HomeConfig; error?: string }
  | { status: 'no_local'; config: null }
  | { status: 'unauthenticated'; config: null };

/**
 * Fetch the server config. Returns null on 404 (no config), throws on network
 * error or 401/403 (surfaced to caller).
 */
export async function fetchServerConfig(): Promise<HomeConfig | null> {
  try {
    const res = await api.get('/twin/home');
    return fromServer(res.data.config);
  } catch (err: any) {
    if (err?.response?.status === 404) return null;
    throw err;
  }
}

/**
 * Push the local config to the backend. On 409 conflict, resolves last-write-wins
 * (most-recent updatedAt wins) after writing a backup.
 */
async function pushToServer(cfg: HomeConfig): Promise<HomeConfig> {
  const baseRevision = cfg._meta?.revision ?? 0;
  try {
    const res = await api.put('/twin/home', {
      config: stripMeta(cfg),
      baseRevision,
    });
    return fromServer(res.data.config);
  } catch (err: any) {
    if (err?.response?.status === 409) {
      // Server has a newer revision. Save backup and resolve.
      const detail = err.response.data?.detail || {};
      const serverCfg = detail.current ? fromServer(detail.current) : null;
      await writeBackup(cfg);
      if (serverCfg) {
        const localDate = Date.parse(cfg.updatedAt || '') || 0;
        const remoteDate = Date.parse(serverCfg.updatedAt || '') || 0;
        if (localDate > remoteDate) {
          // Local wins by timestamp — force-push using the fresh serverRevision.
          const res2 = await api.put('/twin/home', {
            config: stripMeta(cfg),
            baseRevision: detail.serverRevision,
          });
          return fromServer(res2.data.config);
        }
        // Remote wins (or ties) — adopt it, keep backup for the user.
        return serverCfg;
      }
    }
    throw err;
  }
}

/**
 * Main sync entrypoint. Idempotent, safe to call on app resume or manually.
 * Never throws (returns an outcome object). Never silently overwrites a
 * pendingSync=true local config; always pushes it first.
 */
export async function syncHomeConfig(): Promise<SyncOutcome> {
  const local = await loadHomeConfig();

  // Case 1: nothing local, nothing to do beyond a pull attempt
  if (!local) {
    try {
      const server = await fetchServerConfig();
      if (server) {
        await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(server));
        return { status: 'ok', config: server };
      }
      return { status: 'no_local', config: null };
    } catch (err: any) {
      const code = err?.response?.status;
      if (code === 401 || code === 403) return { status: 'unauthenticated', config: null };
      return { status: 'no_local', config: null };
    }
  }

  const meta = local._meta || defaultMeta();

  // Case 2: local has pending changes → PUSH first, ignore what the server has.
  if (meta.pendingSync) {
    try {
      const pushed = await pushToServer(local);
      // Detect if we ended up adopting the server copy after a 409:
      const wasConflict = pushed.updatedAt !== local.updatedAt && pushed.rooms.length !== local.rooms.length;
      await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(pushed));
      if (wasConflict) {
        const backup = local;
        return { status: 'conflict_resolved', config: pushed, backup };
      }
      return { status: 'ok', config: pushed };
    } catch (err: any) {
      const code = err?.response?.status;
      if (code === 401 || code === 403) return { status: 'unauthenticated', config: null };
      // Network error → keep local as-is, mark error message
      const updated = {
        ...local,
        _meta: {
          ...meta,
          pendingSync: true,
          lastSyncError: err?.message || 'network_error',
        },
      };
      await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(updated));
      return { status: 'offline', config: updated, error: err?.message || 'network_error' };
    }
  }

  // Case 3: local is clean → PULL from server, adopt if newer
  try {
    const server = await fetchServerConfig();
    if (!server) {
      // Server has nothing — our local is authoritative. Push it as the initial upload.
      const uploaded = await pushToServer({
        ...local,
        _meta: { ...meta, pendingSync: true },
      });
      await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(uploaded));
      return { status: 'ok', config: uploaded };
    }
    // Compare revisions: server wins if strictly higher (server-owned counter).
    const localRev = meta.revision;
    const serverRev = server._meta?.revision ?? 0;
    if (serverRev > localRev) {
      await AsyncStorage.setItem(STORAGE_KEY_V2, JSON.stringify(server));
      return { status: 'ok', config: server };
    }
    return { status: 'ok', config: local };
  } catch (err: any) {
    const code = err?.response?.status;
    if (code === 401 || code === 403) return { status: 'unauthenticated', config: null };
    return { status: 'offline', config: local, error: err?.message || 'network_error' };
  }
}

/**
 * Convenience: save locally, then trigger a background sync.
 * Returns the local config immediately so the UI can render fast.
 */
export async function saveHomeConfigAndSync(cfg: HomeConfig): Promise<HomeConfig> {
  const local = await saveHomeConfigLocal(cfg);
  // Fire-and-forget backend sync
  syncHomeConfig().catch(() => { /* stored offline */ });
  return local;
}
