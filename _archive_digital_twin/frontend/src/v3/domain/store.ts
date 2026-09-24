// Digital Home V3 · Zustand store with undo/redo
import { create } from "zustand";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { HybridHome, HybridRoom, CanvasMode } from "./types";
import { VARIANT_CATALOG } from "./catalog";
import { footprintRect, rectsOverlap } from "./isoMath";

const STORAGE_KEY = "hometpm.hybrid-home.v3";
const MAX_HISTORY = 30;

type Snapshot = HybridHome;

interface StoreState {
  home: HybridHome;
  history: Snapshot[];
  future: Snapshot[];
  mode: CanvasMode;
  selectedRoomId: string | null;

  // Actions
  setMode: (m: CanvasMode) => void;
  select: (roomId: string | null) => void;
  addRoom: (variantId: string, gridX: number, gridY: number) => string | null;
  moveRoom: (roomId: string, gridX: number, gridY: number) => boolean;
  deleteRoom: (roomId: string) => void;
  duplicateRoom: (roomId: string) => string | null;
  setCamera: (cam: Partial<HybridHome["camera"]>) => void;
  fitHome: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  reset: () => void;
  hydrate: () => Promise<void>;
  persist: () => Promise<void>;

  // Validation
  isPlacementValid: (variantId: string, gx: number, gy: number, excludeRoomId?: string) => { ok: boolean; reason?: "overlap" };
}

function emptyHome(): HybridHome {
  return {
    version: "3.1",
    rooms: [],
    camera: { x: 0, y: 0, zoom: 1 },
    updatedAt: Date.now(),
  };
}

function pushHistory(state: StoreState): Partial<StoreState> {
  return {
    history: [...state.history, cloneHome(state.home)].slice(-MAX_HISTORY),
    future: [],
  };
}

function cloneHome(h: HybridHome): HybridHome {
  return { ...h, rooms: h.rooms.map(r => ({ ...r })), camera: { ...h.camera } };
}

let persistTimer: any = null;
function schedulePersist(get: () => StoreState) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => get().persist(), 300);
}

export const useHomeStore = create<StoreState>((set, get) => ({
  home: emptyHome(),
  history: [],
  future: [],
  mode: "overview",
  selectedRoomId: null,

  setMode: (m) => set({ mode: m, selectedRoomId: m === "overview" ? null : get().selectedRoomId }),
  select: (id) => set({ selectedRoomId: id }),

  isPlacementValid: (variantId, gx, gy, excludeRoomId) => {
    const variant = VARIANT_CATALOG[variantId];
    if (!variant) return { ok: false };
    const proposed = { minX: gx, minY: gy, maxX: gx + variant.cellsW, maxY: gy + variant.cellsL };
    for (const r of get().home.rooms) {
      if (r.id === excludeRoomId) continue;
      const v = VARIANT_CATALOG[r.variantId];
      if (!v) continue;
      if (rectsOverlap(proposed, footprintRect(r, v))) return { ok: false, reason: "overlap" };
    }
    return { ok: true };
  },

  addRoom: (variantId, gridX, gridY) => {
    const check = get().isPlacementValid(variantId, gridX, gridY);
    if (!check.ok) return null;
    const room: HybridRoom = {
      id: `room-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      variantId, gridX, gridY, createdAt: Date.now(),
    };
    set(s => ({
      ...pushHistory(s),
      home: { ...s.home, rooms: [...s.home.rooms, room], updatedAt: Date.now() },
      selectedRoomId: room.id,
    }));
    schedulePersist(get);
    return room.id;
  },

  moveRoom: (roomId, gridX, gridY) => {
    const room = get().home.rooms.find(r => r.id === roomId);
    if (!room || (room.gridX === gridX && room.gridY === gridY)) return false;
    const check = get().isPlacementValid(room.variantId, gridX, gridY, roomId);
    if (!check.ok) return false;
    set(s => ({
      ...pushHistory(s),
      home: {
        ...s.home,
        rooms: s.home.rooms.map(r => r.id === roomId ? { ...r, gridX, gridY } : r),
        updatedAt: Date.now(),
      },
    }));
    schedulePersist(get);
    return true;
  },

  deleteRoom: (roomId) => {
    set(s => ({
      ...pushHistory(s),
      home: { ...s.home, rooms: s.home.rooms.filter(r => r.id !== roomId), updatedAt: Date.now() },
      selectedRoomId: null,
    }));
    schedulePersist(get);
  },

  duplicateRoom: (roomId) => {
    const room = get().home.rooms.find(r => r.id === roomId);
    if (!room) return null;
    const variant = VARIANT_CATALOG[room.variantId];
    if (!variant) return null;
    // Find nearest free spot: right, then below
    const candidates = [
      { gx: room.gridX + variant.cellsW, gy: room.gridY },
      { gx: room.gridX, gy: room.gridY + variant.cellsL },
      { gx: room.gridX - variant.cellsW, gy: room.gridY },
      { gx: room.gridX, gy: room.gridY - variant.cellsL },
    ];
    for (const c of candidates) {
      const chk = get().isPlacementValid(room.variantId, c.gx, c.gy);
      if (chk.ok) return get().addRoom(room.variantId, c.gx, c.gy);
    }
    return null;
  },

  setCamera: (cam) => set(s => ({ home: { ...s.home, camera: { ...s.home.camera, ...cam } } })),

  fitHome: () => {
    const state = get();
    const rooms = state.home.rooms;
    if (rooms.length === 0) return set(s => ({ home: { ...s.home, camera: { x: 0, y: 0, zoom: 1 } } }));
    // Compute logical bounds in grid space
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of rooms) {
      const v = VARIANT_CATALOG[r.variantId];
      if (!v) continue;
      minX = Math.min(minX, r.gridX);
      minY = Math.min(minY, r.gridY);
      maxX = Math.max(maxX, r.gridX + v.cellsW);
      maxY = Math.max(maxY, r.gridY + v.cellsL);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // Zoom to fit ~65% of viewport (unknown viewport size — pick a safe default)
    const spanCells = Math.max(maxX - minX, maxY - minY);
    const zoom = Math.max(0.4, Math.min(1.2, 3.5 / (spanCells + 2)));
    // Translate origin to center this box
    const cell = 128 * zoom;
    const cos30 = Math.cos(Math.PI / 6);
    const sin30 = Math.sin(Math.PI / 6);
    set(s => ({ home: { ...s.home, camera: {
      x: -(cx - cy) * cell * cos30,
      y: -(cx + cy) * cell * sin30 + 40,
      zoom,
    } } }));
  },

  undo: () => {
    const s = get();
    if (s.history.length === 0) return;
    const prev = s.history[s.history.length - 1];
    set({
      history: s.history.slice(0, -1),
      future: [cloneHome(s.home), ...s.future].slice(0, MAX_HISTORY),
      home: prev,
      selectedRoomId: null,
    });
    schedulePersist(get);
  },
  redo: () => {
    const s = get();
    if (s.future.length === 0) return;
    const next = s.future[0];
    set({
      history: [...s.history, cloneHome(s.home)].slice(-MAX_HISTORY),
      future: s.future.slice(1),
      home: next,
      selectedRoomId: null,
    });
    schedulePersist(get);
  },
  canUndo: () => get().history.length > 0,
  canRedo: () => get().future.length > 0,

  reset: () => {
    set({ home: emptyHome(), history: [], future: [], selectedRoomId: null });
    schedulePersist(get);
  },

  hydrate: async () => {
    // Local-first hydrate: paint from AsyncStorage immediately, then
    // reconcile from backend in the background. If backend has a fresher
    // scene, adopt it; otherwise push our local state up.
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as HybridHome;
        if (parsed?.version === "3.1" && Array.isArray(parsed.rooms)) {
          // Filter out rooms whose variantId no longer exists in the
          // catalog. On iOS a stale AsyncStorage with orphan variantIds
          // caused RoomTile to receive `variant === undefined` and
          // crashed on `variant.meta.floorCornersPx.find(...)`.
          const clean: HybridHome = {
            ...parsed,
            rooms: parsed.rooms.filter(r => !!VARIANT_CATALOG[r.variantId]),
          };
          set({ home: clean });
          if (clean.rooms.length !== parsed.rooms.length) {
            // Persist the cleaned state so we don't re-warn on next mount.
            try { await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch {}
          }
        }
      }
    } catch (e) {
      console.warn("[digital-home v3] local hydrate failed", e);
      // Reset to empty on any parse/version error — better than crash.
      try { await AsyncStorage.removeItem(STORAGE_KEY); } catch {}
    }
    // Background backend reconcile — non-blocking.
    (async () => {
      try {
        const { HomeTPM } = await import("../../../src/api");
        const remote = await (HomeTPM as any).twinSceneGet?.();
        if (!remote) return;
        const local = get().home;
        // Adopt backend only if strictly newer.
        if (remote.updatedAt && remote.updatedAt > local.updatedAt) {
          set({ home: {
            version: "3.1",
            rooms: remote.rooms || [],
            camera: remote.camera || { x: 0, y: 0, zoom: 1 },
            updatedAt: remote.updatedAt,
          } });
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(get().home));
        } else if (local.rooms.length > 0 && !remote.updatedAt) {
          // Backend has a scene but no timestamp — push ours to overwrite.
          (HomeTPM as any).twinScenePut?.(local).catch(() => {});
        }
      } catch { /* offline / not signed in — silent */ }
    })();
  },
  persist: async () => {
    const home = get().home;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(home));
    } catch (e) {
      console.warn("[digital-home v3] local persist failed", e);
    }
    // Best-effort backend sync — silent on failure so offline UX keeps
    // working. The next persist call retries automatically.
    try {
      const { HomeTPM } = await import("../../../src/api");
      await (HomeTPM as any).twinScenePut?.(home);
    } catch { /* silent */ }
  },
}));
