/**
 * Digital Twin V2 — Editor & Overview (S4 rewrite).
 * Route: /dev/twin-3d-multiroom
 *
 * Design brief (S4, June 2026):
 *   • ONE floor visible at a time (Overview + Edit). No more Z-stride stacking.
 *   • Compact floor selector at the top; supports many floors via horizontal scroll.
 *   • Full editor toolbox: Add / Delete / Rename / Replace preset / Move to floor
 *     / Rotate / Drag (D-pad) with snap-to-grid + collision + Undo/Redo for ALL ops.
 *   • Autosave (debounced) + explicit "Salva" in edit mode. Sync badge from _meta.
 *   • Overview: external environment (grass, driveway, soft lighting). Tap a
 *     room → open Room View, preserving the active floor on return.
 *
 * Data flow:
 *   HomeConfig  ←→  syncHomeConfig()  ←→  backend
 *        │
 *   editorState = { rooms: RoomPlacement[]; presetIdByRoom: Record<string,string> }
 *   history<editorState> — all mutations go through history.set(). Autosave
 *   watches the same state and writes back into HomeConfig (via saveHomeConfigAndSync).
 */
/* eslint-disable react/no-unknown-property */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Alert, ActivityIndicator, TextInput, Modal, Platform, Animated, Easing } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import * as THREE from 'three';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { applyRendererQuality, applyHDREnvironment } from '@/src/twin3d/renderer-quality';
import { useTheme } from '@/src/theme-context';
import { TwinCameraControls } from '@/src/twin3d/editor/TwinCameraControls';
import { ck } from '@/src/twin3d/twin-checkpoints';
import { TwinV2DebugOverlay } from '@/src/twin3d/twin-checkpoints';
import type { RoomPlacement } from '@/src/twin3d/types';
import { ROOM_PRESETS } from '@/src/twin3d/editor/room-preset-registry';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { DollhouseRoot } from '@/src/twin3d/editor/DollhouseRoot';
import { PremiumLoadingOverlay } from '@/src/twin3d/editor/PremiumLoadingOverlay';
import { TwinSceneStateMachine, useSceneState } from '@/src/twin3d/twin-scene-state';
import { preloadHome } from '@/src/twin3d/twin-scene-preloader';
import { useHistory } from '@/src/twin3d/editor/use-history';
import { PresetErrorBoundary } from '@/src/twin3d/editor/PresetErrorBoundary';
import { snap, isValidPlacement, findOverlaps, roomAABB, GRID_STEP } from '@/src/twin3d/editor/layout-utils';
import { RoomBrowserModal } from '@/src/twin3d/editor/RoomBrowserModal';
import { autoLayout } from '@/src/twin3d/auto-layout';
import {
  loadHomeConfig, syncHomeConfig, saveHomeConfigAndSync,
  floorLabelFor, defaultFloorLabel,
  type HomeConfig, type UserRoom,
} from '@/src/twin3d/home-config-storage';

// ── Types ──────────────────────────────────────────────────────────────
type EditorState = {
  rooms: RoomPlacement[];              // ALL floors (single source of truth)
  presetIdByRoom: Record<string, string>;
};

// ── DEV fallback (only when NO onboarding is saved) ────────────────────
// Set esteso a 9 preset per validare l'Overview multi-stanza in preview.
const DEV_PRESETS = [
  'living_01',        // Soggiorno Grande
  'kitchen_01',       // Cucina L-shape
  'dining_02',        // Sala Pranzo Luxury
  'bedroom_03',       // Master Luxury
  'kids_bedroom_01',  // Cameretta
  'bathroom_02',      // Bagno Luxury
  'studio_01',        // Studio Executive
  'foyer_01',         // Ingresso
  'terrace_01',       // Terrazza (outdoor)
] as const;

function buildDevFallback(): { rooms: UserRoom[]; homeName: string; floorLabels: string[]; floorCount: number } {
  return {
    homeName: 'DEV Fallback',
    floorCount: 1,
    floorLabels: [defaultFloorLabel(0)],
    rooms: DEV_PRESETS.map((presetId, i) => ({
      roomId: `dev_${presetId}_${i}`,
      presetId,
      displayName: ROOM_PRESETS[presetId]?.label ?? presetId,
      floor: 0,
    })),
  };
}

function homeConfigToState(cfg: HomeConfig): EditorState {
  const base = (cfg.placements && cfg.placements.length === cfg.rooms.length)
    ? cfg.placements
    : autoLayout(cfg.rooms);
  const byId = new Map<string, UserRoom>();
  for (const r of cfg.rooms) byId.set(r.roomId, r);
  const rooms: RoomPlacement[] = base.map((p) => {
    const ur = byId.get(p.roomId);
    return {
      ...p,
      floor: ur?.floor ?? p.floor ?? 0,
      label: ur?.displayName ?? p.label ?? p.roomId,
    };
  });
  const presetIdByRoom: Record<string, string> = {};
  for (const r of cfg.rooms) presetIdByRoom[r.roomId] = r.presetId;
  return { rooms, presetIdByRoom };
}

function stateToHomeConfig(prev: HomeConfig, st: EditorState): HomeConfig {
  const rooms: UserRoom[] = st.rooms.map((r) => ({
    roomId: r.roomId,
    presetId: st.presetIdByRoom[r.roomId] ?? '',
    displayName: r.label || r.roomId,
    floor: r.floor ?? 0,
  }));
  const floorCount = Math.max(1, prev.floorCount, ...rooms.map((r) => r.floor + 1));
  return {
    ...prev,
    rooms,
    placements: st.rooms,
    floorCount,
  };
}

function uid() { return 'r_' + Math.random().toString(36).slice(2, 10); }

// ── 3D scene (single floor) ────────────────────────────────────────────
//
// Block C refactor: la scena è composta come:
//   • <DollhouseRoot>      — ground, grid premium, floor slabs, wall graph unificato
//   • per-room <RoomPresetShell renderShell={false}>  — solo hitbox+selection+preset GLB
//
// Il vecchio pattern "staggered mount 300ms per room" è stato rimosso perché il
// preloader (Block A) garantisce che tutti i GLB siano già in cache Metro prima
// del mount → nessun rischio di picco memoria/GPU.
function FloorScene({
  rooms, presetIds, selectedId, editMode, dragOverride,
  envMap, dark,
  onRoomPointerDown, onRoomPointerMove, onRoomPointerUp,
  onRoomTap, onAllPresetsReady,
}: {
  rooms: RoomPlacement[];
  presetIds: Record<string, string>;
  selectedId: string | null;
  editMode: boolean;
  dragOverride: { roomId: string; x: number; z: number } | null;
  envMap: THREE.Texture | null;
  dark: boolean;
  onRoomPointerDown?: (roomId: string, wx: number, wz: number) => void;
  onRoomPointerMove?: (roomId: string, wx: number, wz: number) => void;
  onRoomPointerUp?: (roomId: string) => void;
  onRoomTap?: (roomId: string) => void;
  onAllPresetsReady?: () => void;
}) {
  const roomLod: 'lod1' | 'lod2' = editMode ? 'lod1' : 'lod2';

  // Track ready count for post-warming callback
  const readyRef = useRef(new Set<string>());
  useEffect(() => { readyRef.current = new Set(); }, [rooms.map((r) => r.roomId).join('|')]);

  const handlePresetReady = useCallback((rid: string) => {
    readyRef.current.add(rid);
    if (readyRef.current.size >= rooms.length && rooms.length > 0) {
      onAllPresetsReady?.();
    }
  }, [rooms, onAllPresetsReady]);

  return (
    <>
      {/* Multi-light rig: neutral studio complement to HDR IBL.
       *  Intensities tuned per Charter: additive light, non sostituto della PMREM. */}
      <ambientLight intensity={dark ? 0.35 : 0.55} color={dark ? '#FFF8EC' : '#FFFAF0'} />
      <hemisphereLight args={[dark ? '#EFE7CE' : '#FFF4DE', dark ? '#141820' : '#5A4C36', dark ? 0.6 : 0.9]} />
      <directionalLight position={[8, 14, 8]} intensity={0.9} color="#FFF3D8" />
      <directionalLight position={[-6, 10, -4]} intensity={0.35} color="#D4E0F0" />

      {/* Unified dollhouse — ground/grid/floors/walls all in one composer */}
      <DollhouseRoot
        rooms={rooms}
        adaptiveTransparency={!editMode}
        envMap={envMap}
        envMapIntensity={0.18}
        dark={dark}
        showGrid={!editMode /* in edit mode hide grid so d-pad snap is more readable */}
        showCeilingCap={editMode}
      />

      {/* Preset GLBs only (renderShell=false → no walls/floor/baseboards) */}
      {rooms.map((r) => {
        const override = dragOverride && dragOverride.roomId === r.roomId
          ? { x: dragOverride.x, z: dragOverride.z }
          : undefined;
        return (
          <Suspense key={r.roomId} fallback={null}>
            <PresetErrorBoundary roomId={r.roomId} presetId={presetIds[r.roomId]}>
              <RoomPresetShell
                room={r}
                presetId={presetIds[r.roomId]}
                lod={roomLod}
                selected={r.roomId === selectedId}
                renderShell={false}
                envMap={envMap ?? undefined}
                envMapIntensity={0.18}
                hideCeiling
                positionOverride={override}
                onPresetReady={handlePresetReady}
                onPointerDown={editMode ? onRoomPointerDown : (rid) => onRoomTap?.(rid)}
                onPointerMove={editMode ? onRoomPointerMove : undefined}
                onPointerUp={editMode ? onRoomPointerUp : undefined}
              />
            </PresetErrorBoundary>
          </Suspense>
        );
      })}
    </>
  );
}

/**
 * SceneWarmingProbe — Riservato per uso futuro (frame-based warming).
 * Attualmente non utilizzato: la macchina a stati usa timer deterministici
 * (vedi useEffect preload → warming/ready/visible/interactive in TwinEditor).
 * Mantenuto perché la firma è utile se in futuro vorremo tempificare in
 * base a frame effettivi (utile su device lenti).
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function _SceneWarmingProbe() { return null; }

// ── Camera controller MOVED to src/twin3d/editor/TwinCameraControls.tsx ───
// Il vecchio CameraFit + OrbitControls è stato sostituito da TwinCameraControls
// (basato su camera-controls@3.1.0 via drei/native) — feel touch premium,
// auto-fit bbox, damping. Vedi TwinCameraControls per il tuning completo.

// ── Component ─────────────────────────────────────────────────────────
export default function TwinEditor() {
  const router = useRouter();
  const params = useLocalSearchParams<{ floor?: string; debug?: string }>();
  const { dark } = useTheme();
  // Debug overlay: attivo se query ?debug=1 oppure env var (esplicito
  // opt-in — in DEV mode di default resta nascosto per QA visiva pulita).
  const debugOverlayVisible = !!(
    params.debug === '1' ||
    process.env.EXPO_PUBLIC_TWIN_V2_DEBUG === '1'
  );
  // ── ROUTE MOUNT CHECKPOINT ──────────────────────────────────────────
  useEffect(() => {
    // Marker persistito: delimita l'inizio di un run Twin V2. Se l'app
    // crasha DOPO questo marker, sappiamo che il problema è nel mount.
    // eslint-disable-next-line @typescript-eslint/no-require-imports, global-require
    const cp = require('@/src/twin3d/twin-checkpoints');
    if (cp.ckMarker) cp.ckMarker('TWIN V2 MOUNT START');
    ck('route:twin-overview mounted');
    return () => {
      ck('route:twin-overview unmounted');
    };
  }, []);
  const [loading, setLoading] = useState(true);
  const [cfg, setCfg] = useState<HomeConfig | null>(null);
  const [homeName, setHomeName] = useState<string>('Home Overview');
  const [source, setSource] = useState<'onboarding' | 'dev_fallback'>('dev_fallback');
  const [syncBadge, setSyncBadge] = useState<string | null>(null);

  const [state, setState, history] = useHistory<EditorState>({ rooms: [], presetIdByRoom: {} });
  const [activeFloor, setActiveFloor] = useState<number>(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);

  // Modal states
  const [browserVisible, setBrowserVisible] = useState(false);
  const [browserMode, setBrowserMode] = useState<'add' | 'replace'>('add');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [moveFloorOpen, setMoveFloorOpen] = useState(false);
  const [floorRenameOpen, setFloorRenameOpen] = useState(false);
  const [floorRenameIdx, setFloorRenameIdx] = useState(0);
  const [floorRenameDraft, setFloorRenameDraft] = useState('');

  // Drag state (NOT part of history — the history commit happens on pointer-up)
  const dragRef = useRef<{
    roomId: string;
    startX: number; startZ: number;    // room's original position
    grabX: number; grabZ: number;      // world point where the finger touched
    downTime: number;                  // for tap-vs-drag discrimination
    moved: boolean;
  } | null>(null);
  const [dragOverride, setDragOverride] = useState<{ roomId: string; x: number; z: number } | null>(null);
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  // ── Block A: Scene state machine + Block B: HDR env texture ─────────
  const sceneMachineRef = useRef<TwinSceneStateMachine>(new TwinSceneStateMachine());
  const sceneState = useSceneState(sceneMachineRef.current);
  const [envMap, setEnvMap] = useState<THREE.Texture | null>(null);
  const [sceneOpacity] = useState(() => new Animated.Value(0));

  // Fade-in della scena quando la state machine passa a 'visible'
  useEffect(() => {
    if (sceneState.phase === 'visible' || sceneState.phase === 'interactive') {
      Animated.timing(sceneOpacity, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [sceneState.phase, sceneOpacity]);

  // ── Load HomeConfig ─────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loaded: HomeConfig | null = null;
      try {
        const outcome = await syncHomeConfig();
        if (outcome.status === 'ok' || outcome.status === 'conflict_resolved' || outcome.status === 'offline') {
          loaded = outcome.config;
          if (outcome.status === 'offline') setSyncBadge('Offline');
          if (outcome.status === 'conflict_resolved') setSyncBadge('Conflitto risolto');
        }
      } catch { /* ignore */ }
      if (!loaded) loaded = await loadHomeConfig();
      if (cancelled) return;

      if (loaded && loaded.rooms.length > 0) {
        setCfg(loaded);
        setHomeName(loaded.homeName);
        setSource('onboarding');
        setState(homeConfigToState(loaded));
      } else {
        // DEV fallback — synthesize a HomeConfig-shaped object in memory so
        // saves during DEV don't accidentally push over a real home.
        const fb = buildDevFallback();
        const fbCfg: HomeConfig = {
          homeName: fb.homeName,
          floorCount: fb.floorCount,
          floorLabels: fb.floorLabels,
          rooms: fb.rooms,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          schemaVersion: 1,
        };
        setCfg(fbCfg);
        setHomeName(fb.homeName);
        setSource('dev_fallback');
        setState(homeConfigToState(fbCfg));
      }
      // Honor incoming ?floor= param (from Room View back-nav)
      const initialFloor = params.floor ? parseInt(String(params.floor), 10) : 0;
      setActiveFloor(Number.isFinite(initialFloor) ? initialFloor : 0);
      history.clear();
      setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Autosave (debounced) — only when not DEV fallback ───────────────
  const autosaveTimer = useRef<any>(null);
  const skipNextAutosave = useRef<boolean>(true);   // don't autosave the initial load
  useEffect(() => {
    if (loading || !cfg || source === 'dev_fallback') return;
    if (skipNextAutosave.current) { skipNextAutosave.current = false; return; }
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(async () => {
      const next = stateToHomeConfig(cfg, state);
      const local = await saveHomeConfigAndSync(next);
      setCfg(local);
      setSyncBadge(local._meta?.pendingSync ? 'Salvato · sync in corso…' : 'Salvato');
      // Auto-clear the badge after 2s
      setTimeout(() => setSyncBadge((b) => (b && b.startsWith('Salvato') ? null : b)), 2000);
    }, 700);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // ── Derived views ───────────────────────────────────────────────────
  const floorCount = useMemo(() => {
    if (!cfg) return 1;
    return Math.max(cfg.floorCount, ...state.rooms.map((r) => (r.floor ?? 0) + 1), 1);
  }, [cfg, state.rooms]);

  const floorLabels = useMemo(
    () => Array.from({ length: floorCount }, (_, i) => cfg ? floorLabelFor(cfg, i) : defaultFloorLabel(i)),
    [floorCount, cfg],
  );

  const roomsOnActiveFloor = useMemo(
    () => state.rooms.filter((r) => (r.floor ?? 0) === activeFloor),
    [state.rooms, activeFloor],
  );

  // ── Block A: preload solo gli asset del piano attivo ─────────────────
  // Ogni volta che cambia il piano attivo (o i preset), avvia il preloader:
  //   idle → loading → warming (setto quando presets ready via callback)
  const preloadKey = useMemo(
    () => roomsOnActiveFloor.map((r) => `${r.roomId}:${state.presetIdByRoom[r.roomId] ?? ''}`).sort().join('|'),
    [roomsOnActiveFloor, state.presetIdByRoom],
  );
  useEffect(() => {
    if (loading) return;
    if (roomsOnActiveFloor.length === 0) {
      sceneMachineRef.current.reset();
      return;
    }
    let cancelled = false;
    const machine = sceneMachineRef.current;
    machine.reset();
    machine.transition('loading', { progress: 0, message: 'Carico gli ambienti…' });
    // Determina LOD: overview = lod2, edit = lod1
    const lodPick: 'glbLod1' | 'glbLod2' = editMode ? 'glbLod1' : 'glbLod2';
    const assetIds: number[] = [];
    for (const r of roomsOnActiveFloor) {
      const pid = state.presetIdByRoom[r.roomId];
      if (!pid) continue;
      const p = ROOM_PRESETS[pid];
      if (!p) continue;
      const id = p[lodPick];
      if (typeof id === 'number') assetIds.push(id);
    }
    // Concurrency: 2 su native, 4 su web
    const conc = Platform.OS === 'web' ? 4 : 2;
    preloadHome({ assetIds, machine, concurrency: conc, timeoutMs: 9000 })
      .then(() => {
        if (cancelled) return;
        // Preloader completo → warming (shaders compilano al primo frame).
        // Timing deterministico: warming(280ms) → ready(80ms) → visible(320ms fade) → interactive.
        machine.transition('warming', { progress: 0.85, message: 'Rifinisco luci e materiali…' });
        setTimeout(() => {
          if (cancelled) return;
          machine.transition('ready', { progress: 0.98 });
          setTimeout(() => {
            if (cancelled) return;
            machine.transition('visible', { progress: 1 });
            setTimeout(() => {
              if (cancelled) return;
              machine.transition('interactive', { progress: 1 });
            }, 320);
          }, 80);
        }, 280);
      })
      .catch(() => { /* preloader non rifiuta mai */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadKey, loading, editMode]);

  const overlaps = useMemo(() => findOverlaps(roomsOnActiveFloor), [roomsOnActiveFloor]);
  const invalid = overlaps.length > 0;
  const selectedRoom = roomsOnActiveFloor.find((r) => r.roomId === selectedId);
  const selectedPresetId = selectedRoom ? state.presetIdByRoom[selectedRoom.roomId] : undefined;

  // Clear selection when switching floor
  const switchFloor = useCallback((idx: number) => {
    setActiveFloor(idx);
    setSelectedId(null);
  }, []);

  // ── Mutations ───────────────────────────────────────────────────────
  const addRoom = useCallback((presetId: string) => {
    const preset = ROOM_PRESETS[presetId];
    if (!preset) return;
    // Compute a non-overlapping insertion point on the active floor
    const same = state.rooms.filter((r) => (r.floor ?? 0) === activeFloor);
    let baseX = 0, baseZ = 0;
    if (same.length > 0) {
      let maxX = -Infinity;
      for (const r of same) {
        const b = roomAABB(r);
        if (b.maxX > maxX) maxX = b.maxX;
      }
      baseX = maxX + preset.suggestedFootprintWidth / 2 + 0.5;
    }
    // Try 8 positions if the first collides
    const tryPositions = [
      [baseX, baseZ], [baseX, baseZ + preset.suggestedFootprintLength + 0.5],
      [baseX, baseZ - preset.suggestedFootprintLength - 0.5],
      [baseX + preset.suggestedFootprintWidth + 0.5, baseZ], [baseX - preset.suggestedFootprintWidth - 0.5, baseZ],
      [0, baseZ + preset.suggestedFootprintLength + 0.5], [0, baseZ - preset.suggestedFootprintLength - 0.5],
      [preset.suggestedFootprintWidth * 2, 0],
    ];
    const roomId = uid();
    let placed: RoomPlacement | null = null;
    for (const [x, z] of tryPositions) {
      const candidate: RoomPlacement = {
        roomId,
        type: preset.roomType,
        floor: activeFloor,
        x: snap(x), z: snap(z),
        rotationY: 0,
        // BLOCK 2 · width/length copied from *suggested* footprint at insert-time.
        // `footprint` becomes the authoritative field going forward.
        width: preset.suggestedFootprintWidth,
        length: preset.suggestedFootprintLength,
        height: 2.70,
        footprint: { kind: 'rect' as const, width: preset.suggestedFootprintWidth, length: preset.suggestedFootprintLength },
        label: preset.label,
      };
      if (isValidPlacement(candidate, same)) { placed = candidate; break; }
    }
    if (!placed) {
      // Fallback: put it far right — will show overlap warning to user
      placed = {
        roomId,
        type: preset.roomType,
        floor: activeFloor,
        x: snap(baseX + preset.suggestedFootprintWidth * 2),
        z: 0, rotationY: 0,
        // BLOCK 2 · width/length copied from *suggested* footprint at insert-time.
        // `footprint` becomes the authoritative field going forward.
        width: preset.suggestedFootprintWidth,
        length: preset.suggestedFootprintLength,
        height: 2.70,
        footprint: { kind: 'rect' as const, width: preset.suggestedFootprintWidth, length: preset.suggestedFootprintLength },
        label: preset.label,
      };
    }
    setState((prev) => ({
      rooms: [...prev.rooms, placed!],
      presetIdByRoom: { ...prev.presetIdByRoom, [roomId]: presetId },
    }));
    setSelectedId(roomId);
  }, [state.rooms, activeFloor, setState]);

  const deleteSelected = useCallback(() => {
    if (!selectedRoom) return;
    Alert.alert(
      'Elimina stanza',
      `Vuoi eliminare "${selectedRoom.label ?? selectedRoom.roomId}"? Questa azione può essere annullata con Undo.`,
      [
        { text: 'Annulla', style: 'cancel' },
        {
          text: 'Elimina', style: 'destructive',
          onPress: () => {
            const rid = selectedRoom.roomId;
            setState((prev) => {
              const rooms = prev.rooms.filter((r) => r.roomId !== rid);
              const presetIdByRoom = { ...prev.presetIdByRoom };
              delete presetIdByRoom[rid];
              return { rooms, presetIdByRoom };
            });
            setSelectedId(null);
          },
        },
      ],
    );
  }, [selectedRoom, setState]);

  const renameSelected = useCallback(() => {
    if (!selectedRoom) return;
    setRenameDraft(selectedRoom.label || '');
    setRenameOpen(true);
  }, [selectedRoom]);

  const commitRename = useCallback(() => {
    if (!selectedRoom) { setRenameOpen(false); return; }
    const newLabel = renameDraft.trim();
    if (!newLabel) { setRenameOpen(false); return; }
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? { ...r, label: newLabel } : r)),
    }));
    setRenameOpen(false);
  }, [selectedRoom, renameDraft, setState]);

  const openBrowserForAdd = useCallback(() => { setBrowserMode('add'); setBrowserVisible(true); }, []);
  const openBrowserForReplace = useCallback(() => { if (selectedRoom) { setBrowserMode('replace'); setBrowserVisible(true); } }, [selectedRoom]);

  const onBrowserPick = useCallback((presetId: string) => {
    if (browserMode === 'add') {
      addRoom(presetId);
    } else if (browserMode === 'replace' && selectedRoom) {
      const preset = ROOM_PRESETS[presetId];
      if (!preset) { setBrowserVisible(false); return; }
      // BLOCK 2 · CRITICAL FIX: replace preset MUST NOT modify the room's
      // footprint. The new preset is placed INSIDE the existing footprint
      // as-is. If it does not fit (fit-check emits FIT_WARNING), we surface
      // a soft warning but never auto-resize.
      const candidate: RoomPlacement = {
        ...selectedRoom,
        type: preset.roomType,
        // NOTE: width/length/footprint intentionally left unchanged.
      };
      // Optional non-blocking fit hint
      try {
        const { getPresetContentBounds } = require('@/src/twin3d/editor/room-preset-registry');
        const { checkPresetFit } = require('@/src/twin3d/fit-check');
        const { getRoomFootprint } = require('@/src/twin3d/types');
        const content = getPresetContentBounds(presetId);
        if (content) {
          const fit = checkPresetFit(getRoomFootprint(candidate), content);
          if (fit.status === 'FIT_WARNING') {
            Alert.alert(
              'Preset più grande della stanza',
              `Il nuovo preset supera il footprint della stanza (${fit.reason}, +${fit.overflowWidth.toFixed(2)}×${fit.overflowLength.toFixed(2)}m). Il footprint NON verrà modificato. Puoi ridimensionare manualmente la stanza in seguito se serve.`,
            );
          }
        }
      } catch { /* fit-check is best-effort */ }
      const others = state.rooms.filter((r) => r.roomId !== selectedRoom.roomId && (r.floor ?? 0) === (selectedRoom.floor ?? 0));
      if (!isValidPlacement(candidate, others)) {
        Alert.alert(
          'Collisione dopo sostituzione',
          'La stanza mantiene il suo footprint, ma la posizione attuale entra in collisione con altre stanze. Verifica manualmente.',
        );
      }
      setState((prev) => ({
        rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)),
        presetIdByRoom: { ...prev.presetIdByRoom, [selectedRoom.roomId]: presetId },
      }));
    }
    setBrowserVisible(false);
  }, [browserMode, selectedRoom, state.rooms, setState, addRoom]);

  const moveSelected = useCallback((dx: number, dz: number) => {
    if (!selectedRoom) return;
    const candidate: RoomPlacement = {
      ...selectedRoom,
      x: snap(selectedRoom.x + dx),
      z: snap(selectedRoom.z + dz),
    };
    const others = state.rooms.filter((r) => r.roomId !== selectedRoom.roomId && (r.floor ?? 0) === (selectedRoom.floor ?? 0));
    if (!isValidPlacement(candidate, others)) return;
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)),
    }));
  }, [selectedRoom, state.rooms, setState]);

  const rotateSelected = useCallback(() => {
    if (!selectedRoom) return;
    const candidate: RoomPlacement = {
      ...selectedRoom,
      rotationY: (selectedRoom.rotationY + Math.PI / 2) % (Math.PI * 2),
    };
    const others = state.rooms.filter((r) => r.roomId !== selectedRoom.roomId && (r.floor ?? 0) === (selectedRoom.floor ?? 0));
    if (!isValidPlacement(candidate, others)) {
      Alert.alert('Rotazione bloccata', 'La rotazione causerebbe una sovrapposizione con un\'altra stanza sullo stesso piano.');
      return;
    }
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)),
    }));
  }, [selectedRoom, state.rooms, setState]);

  const moveToFloor = useCallback((targetFloor: number) => {
    if (!selectedRoom) return;
    setMoveFloorOpen(false);
    if (targetFloor === selectedRoom.floor) return;
    // Same position — check collision on target floor
    const candidate: RoomPlacement = { ...selectedRoom, floor: targetFloor };
    const others = state.rooms.filter((r) => r.roomId !== selectedRoom.roomId && (r.floor ?? 0) === targetFloor);
    if (!isValidPlacement(candidate, others)) {
      // Try nudging: search a free spot
      let ok = false;
      for (let step = 1; step <= 8 && !ok; step++) {
        for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step]]) {
          const cc = { ...candidate, x: snap(candidate.x + dx * GRID_STEP * 2), z: snap(candidate.z + dz * GRID_STEP * 2) };
          if (isValidPlacement(cc, others)) {
            setState((prev) => ({
              ...prev,
              rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? cc : r)),
            }));
            ok = true;
            break;
          }
        }
      }
      if (!ok) {
        Alert.alert('Impossibile spostare', 'Nessuna posizione libera trovata sul piano di destinazione. Sposta prima le altre stanze.');
        return;
      }
    } else {
      setState((prev) => ({
        ...prev,
        rooms: prev.rooms.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)),
      }));
    }
    setActiveFloor(targetFloor);
    setSyncBadge(`Spostata in ${floorLabels[targetFloor]}`);
    setTimeout(() => setSyncBadge(null), 1500);
  }, [selectedRoom, state.rooms, floorLabels, setState]);

  const manualSave = useCallback(async () => {
    if (invalid) {
      Alert.alert('Layout non valido', 'Ci sono sovrapposizioni. Correggi prima di salvare.');
      return;
    }
    if (!cfg) return;
    const next = stateToHomeConfig(cfg, state);
    const local = await saveHomeConfigAndSync(next);
    setCfg(local);
    setSyncBadge(local._meta?.pendingSync ? 'Salvato · sync in corso…' : 'Salvato ✓');
    setEditMode(false);
    setSelectedId(null);
    setTimeout(() => setSyncBadge((b) => (b && b.startsWith('Salvato') ? null : b)), 2000);
  }, [cfg, state, invalid]);

  const openRoomView = useCallback((roomId: string) => {
    // Route via the production surface (/twin-room). The DEV route still
    // works but users always enter through the production hierarchy.
    router.push({ pathname: '/twin-room', params: { roomId, returnFloor: String(activeFloor) } });
  }, [router, activeFloor]);

  // ── Touch drag on the shell (edit mode only) ────────────────────────
  const TAP_MAX_MS = 350;

  const onRoomPointerDown = useCallback((roomId: string, wx: number, wz: number) => {
    const r = state.rooms.find((rr) => rr.roomId === roomId);
    if (!r || (r.floor ?? 0) !== activeFloor) return;
    setSelectedId(roomId);
    dragRef.current = {
      roomId,
      startX: r.x, startZ: r.z,
      grabX: wx, grabZ: wz,
      downTime: Date.now(),
      moved: false,
    };
    setOrbitEnabled(false);
  }, [state.rooms, activeFloor]);

  const onRoomPointerMove = useCallback((_roomId: string, wx: number, wz: number) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = wx - d.grabX;
    const dz = wz - d.grabZ;
    if (!d.moved) {
      if (Math.hypot(dx, dz) < 0.05) return;   // ignore jitter
      d.moved = true;
    }
    setDragOverride({ roomId: d.roomId, x: d.startX + dx, z: d.startZ + dz });
  }, []);

  const onRoomPointerUp = useCallback((roomId: string) => {
    const d = dragRef.current;
    dragRef.current = null;
    setOrbitEnabled(true);
    if (!d) return;
    const held = Date.now() - d.downTime;
    const drag = dragOverride;
    setDragOverride(null);
    if (!d.moved || !drag) {
      // Tap gesture — in edit mode a tap just keeps the selection.
      if (held < TAP_MAX_MS) {
        // Already selected on pointerDown; no further action.
        return;
      }
      return;
    }
    // Snap the drop to grid, then validate collision. If invalid → revert.
    const finalX = snap(drag.x);
    const finalZ = snap(drag.z);
    const room = state.rooms.find((r) => r.roomId === d.roomId);
    if (!room) return;
    const candidate: RoomPlacement = { ...room, x: finalX, z: finalZ };
    const others = state.rooms.filter(
      (r) => r.roomId !== d.roomId && (r.floor ?? 0) === (room.floor ?? 0),
    );
    if (!isValidPlacement(candidate, others)) {
      // Revert — don't touch history.
      return;
    }
    // Commit as ONE history step.
    setState((prev) => ({
      ...prev,
      rooms: prev.rooms.map((r) => (r.roomId === d.roomId ? candidate : r)),
    }));
  }, [dragOverride, state.rooms, setState]);

  // Tap in Overview mode → open Room View (no drag in overview)
  const onRoomTapOverview = useCallback((roomId: string) => {
    const r = state.rooms.find((rr) => rr.roomId === roomId);
    if (!r || (r.floor ?? 0) !== activeFloor) return;
    openRoomView(roomId);
  }, [state.rooms, activeFloor, openRoomView]);

  // ── Floor rename ────────────────────────────────────────────────────
  const openFloorRename = useCallback((idx: number) => {
    setFloorRenameIdx(idx);
    setFloorRenameDraft(cfg ? floorLabelFor(cfg, idx) : defaultFloorLabel(idx));
    setFloorRenameOpen(true);
  }, [cfg]);

  const commitFloorRename = useCallback(() => {
    if (!cfg) { setFloorRenameOpen(false); return; }
    const name = floorRenameDraft.trim();
    const labels = [...(cfg.floorLabels || [])];
    while (labels.length < floorCount) labels.push('');
    labels[floorRenameIdx] = name;   // empty string → falls back to default
    const next: HomeConfig = { ...cfg, floorLabels: labels };
    setCfg(next);
    setFloorRenameOpen(false);
    // Trigger autosave path: force a state re-tick so the debounced saver runs.
    setState((prev) => ({ ...prev }));
  }, [cfg, floorCount, floorRenameDraft, floorRenameIdx, setState]);

  // ── Render ──────────────────────────────────────────────────────────
  if (loading) {
    // Fase pre-scene: showing the SAME premium overlay used post-scene loading.
    // Coerenza visiva end-to-end: nessun flash tra bootstrap e scena.
    const bootstrapState = {
      phase: 'loading' as const,
      progress: 0.05,
      message: 'Preparo la tua casa…',
      hasFailures: false,
      detail: undefined,
    };
    return (
      <SafeAreaView style={[styles.root, { backgroundColor: dark ? '#0A0B0D' : '#F5F0E6' }]} edges={['top', 'bottom']}>
        <PremiumLoadingOverlay state={bootstrapState} dark={dark} />
      </SafeAreaView>
    );
  }

  const bbox = (() => {
    if (roomsOnActiveFloor.length === 0) return { minX: -6, maxX: 6, minZ: -6, maxZ: 6 };
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const r of roomsOnActiveFloor) {
      const b = roomAABB(r);
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    return { minX, maxX, minZ, maxZ };
  })();

  return (
    <GestureHandlerRootView style={[styles.root, { backgroundColor: dark ? '#0A0B0D' : '#F5F0E6' }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={[styles.root, { backgroundColor: dark ? '#0A0B0D' : '#F5F0E6' }]} edges={['top', 'bottom']}>
        {/* collapsable={false} è CRITICO per iOS New Architecture:
         *  senza questo, il GLView interno al Canvas viene smontato/rimontato
         *  a ogni re-render del parent → crash nativo iOS documentato
         *  (upstream: expo/expo#37725, react-three-fiber#3557). */}
        <View style={styles.canvasWrap} collapsable={false}>
          {/* ── SAFE MODE (POST-NATIVE-CRASH-AUDIT — root cause: View
           *  flattening iOS New Architecture) ─────────────────────────
           *  Fix primario: `collapsable={false}` sul parent View (sopra).
           *  Fix secondari (mantenuti per stabilità mobile):
           *   - `shadows` prop OFF: shadow map con 9 rooms era candidato
           *     GPU pressure #1 su iOS.
           *   - antialias OFF su native: retina è già alta densità.
           *   - pixel ratio native = 2 (default retina). */}
          <Animated.View
            style={{ flex: 1, opacity: sceneOpacity }}
            collapsable={false}
          >
          <Canvas
            gl={{ antialias: Platform.OS === 'web', alpha: false }}
            onCreated={(s: any) => {
              ck('Canvas:onCreated');
              try {
                // DPR: setPixelRatio SOLO su web. Su native R3F fiber-native
                // imposta automaticamente il PR corretto della GLView.
                if (Platform.OS === 'web') {
                  const w: any = (globalThis as any).window;
                  const target = Math.min(2, (w && w.devicePixelRatio) || 2);
                  s.gl.setPixelRatio(target);
                  ck('Canvas:pixelRatio-set', { target });
                }
                const rawGl = s.gl?.getContext?.();
                ck('Canvas:viewport', {
                  drawingBufferW: rawGl?.drawingBufferWidth,
                  drawingBufferH: rawGl?.drawingBufferHeight,
                });
              } catch (e) {
                ck('Canvas:pixelRatio-fail', { message: (e as Error).message });
              }
              applyRendererQuality(s.gl, s.scene);
              ck('Canvas:renderer-ready', { roomCount: roomsOnActiveFloor.length });
              // Block B: kick off async HDR load + PMREM bake (non-blocking)
              applyHDREnvironment(s.gl, s.scene).then((tex) => {
                if (tex) {
                  setEnvMap(tex);
                  ck('Canvas:envMap-ready');
                }
              });
            }}
          >
            <TwinCameraControls bbox={bbox} mode={editMode ? 'edit' : 'overview'} enabled={orbitEnabled} />
            <FloorScene
              rooms={roomsOnActiveFloor}
              presetIds={state.presetIdByRoom}
              envMap={envMap}
              dark={dark}
              onAllPresetsReady={() => {
                // Block A: presets caricati → warming (probe attende 2 frames)
                const m = sceneMachineRef.current;
                if (m.getState().phase === 'loading') {
                  m.transition('warming', { progress: 0.85 });
                }
              }}
              selectedId={selectedId}
              editMode={editMode}
              dragOverride={dragOverride}
              onRoomPointerDown={onRoomPointerDown}
              onRoomPointerMove={onRoomPointerMove}
              onRoomPointerUp={onRoomPointerUp}
              onRoomTap={onRoomTapOverview}
            />
          </Canvas>
          </Animated.View>

          {/* Block A: Premium loading overlay (copre la scena finché non è pronta) */}
          <PremiumLoadingOverlay state={sceneState} dark={dark} />

          {/* Debug overlay (visibile SOLO in dev / con ?debug=1 / con env).
           *  Mostra gli ultimi checkpoint TwinV2/ck sullo schermo — utile per
           *  identificare l'ultimo step raggiunto prima di un crash on-device. */}
          {debugOverlayVisible && <TwinV2DebugOverlay visible />}

          {/* ── Top bar ── */}
          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}>
              <Ionicons name="chevron-back" size={20} color="#FFF" />
            </Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>{editMode ? 'Edit Mode' : homeName}</Text>
              <Text style={styles.subtitle}>
                {roomsOnActiveFloor.length} stanz{roomsOnActiveFloor.length === 1 ? 'a' : 'e'} · grid {GRID_STEP}m
                {invalid ? ` · ⚠ ${overlaps.length} overlap` : ' · ✓ valido'}
                {source === 'dev_fallback' ? ' · DEV FALLBACK' : ''}
              </Text>
            </View>
            {syncBadge && (
              <View style={styles.syncBadge}>
                <Text style={styles.syncBadgeText}>{syncBadge}</Text>
              </View>
            )}
            <Pressable
              style={[styles.modeBtn, { backgroundColor: editMode ? '#DC5A3E' : '#248A59' }]}
              onPress={() => (editMode ? manualSave() : setEditMode(true))}
            >
              <Ionicons name={editMode ? 'checkmark' : 'construct'} size={16} color="#FFF" />
              <Text style={styles.modeBtnText}>{editMode ? 'Salva' : 'Modifica'}</Text>
            </Pressable>
          </View>

          {/* ── Floor selector (always visible) ── */}
          <View style={styles.floorBar}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8, gap: 6, alignItems: 'center' }}>
              {floorLabels.map((label, idx) => (
                <View key={idx} style={styles.floorPillWrap}>
                  <Pressable
                    onPress={() => switchFloor(idx)}
                    onLongPress={() => openFloorRename(idx)}
                    delayLongPress={500}
                    style={[styles.floorPill, activeFloor === idx && styles.floorPillActive]}
                  >
                    <Text style={[styles.floorPillText, activeFloor === idx && { color: '#FFF' }]}>{label}</Text>
                  </Pressable>
                  {activeFloor === idx && (
                    <Pressable onPress={() => openFloorRename(idx)} style={styles.floorEditBtn} hitSlop={8}>
                      <Ionicons name="create-outline" size={12} color="#FFF" />
                    </Pressable>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>

          {/* ── Room chips (edit mode only) ── */}
          {editMode && roomsOnActiveFloor.length > 0 && (
            <View style={styles.chipsWrap}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8, gap: 6 }}>
                {roomsOnActiveFloor.map((r) => (
                  <Pressable
                    key={r.roomId}
                    onPress={() => setSelectedId(r.roomId === selectedId ? null : r.roomId)}
                    style={[styles.chip, r.roomId === selectedId && styles.chipActive]}
                  >
                    <View style={[styles.chipDot, { backgroundColor: r.color ?? '#888' }]} />
                    <Text style={styles.chipText}>{r.label ?? r.roomId}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}

          {/* ── Undo/Redo (edit mode only) ── */}
          {editMode && (
            <View style={styles.undoBar}>
              <Pressable style={[styles.undoBtn, !history.canUndo && styles.undoBtnDisabled]}
                onPress={() => history.canUndo && history.undo()}>
                <Ionicons name="arrow-undo" size={16} color={history.canUndo ? '#FFF' : '#888'} />
              </Pressable>
              <Pressable style={[styles.undoBtn, !history.canRedo && styles.undoBtnDisabled]}
                onPress={() => history.canRedo && history.redo()}>
                <Ionicons name="arrow-redo" size={16} color={history.canRedo ? '#FFF' : '#888'} />
              </Pressable>
            </View>
          )}

          {/* ── Tap-to-open Room View (overview mode) ── */}
          {!editMode && roomsOnActiveFloor.length > 0 && (
            <View style={styles.overviewList}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8, gap: 6 }}>
                {roomsOnActiveFloor.map((r) => (
                  <Pressable key={r.roomId} style={styles.overviewChip} onPress={() => openRoomView(r.roomId)}>
                    <Ionicons name="home" size={12} color="#7AF0AF" />
                    <Text style={styles.overviewChipText}>{r.label ?? r.roomId}</Text>
                    <Ionicons name="chevron-forward" size={12} color="#F0EDE3" />
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}

          {/* ── Edit tools ── */}
          {editMode && (
            <View style={styles.editTools}>
              <Pressable style={styles.editToolBtn} onPress={openBrowserForAdd}>
                <Ionicons name="add-circle" size={18} color="#FFF" />
                <Text style={styles.editToolText}>Aggiungi</Text>
              </Pressable>
              {selectedRoom && (
                <>
                  <Pressable style={styles.editToolBtn} onPress={renameSelected}>
                    <Ionicons name="pencil" size={16} color="#FFF" />
                    <Text style={styles.editToolText}>Rinomina</Text>
                  </Pressable>
                  <Pressable style={styles.editToolBtn} onPress={openBrowserForReplace}>
                    <Ionicons name="swap-horizontal" size={16} color="#FFF" />
                    <Text style={styles.editToolText}>Sostituisci</Text>
                  </Pressable>
                  <Pressable style={styles.editToolBtn} onPress={() => setMoveFloorOpen(true)}>
                    <Ionicons name="layers" size={16} color="#FFF" />
                    <Text style={styles.editToolText}>Piano…</Text>
                  </Pressable>
                  <Pressable style={[styles.editToolBtn, { backgroundColor: '#8B2E28' }]} onPress={deleteSelected}>
                    <Ionicons name="trash" size={16} color="#FFF" />
                    <Text style={styles.editToolText}>Elimina</Text>
                  </Pressable>
                </>
              )}
            </View>
          )}

          {/* ── D-pad + rotate (edit mode + selection) ── */}
          {editMode && selectedRoom && (
            <View style={styles.controls}>
              <View style={styles.dpad}>
                <View style={styles.dpadRow}>
                  <View style={styles.dpadSpacer} />
                  <Pressable style={styles.dpadBtn} onPress={() => moveSelected(0, -GRID_STEP)}>
                    <Ionicons name="chevron-up" size={22} color="#FFF" />
                  </Pressable>
                  <View style={styles.dpadSpacer} />
                </View>
                <View style={styles.dpadRow}>
                  <Pressable style={styles.dpadBtn} onPress={() => moveSelected(-GRID_STEP, 0)}>
                    <Ionicons name="chevron-back" size={22} color="#FFF" />
                  </Pressable>
                  <Pressable style={[styles.dpadBtn, { backgroundColor: '#B67A2E' }]} onPress={rotateSelected}>
                    <Ionicons name="refresh" size={20} color="#FFF" />
                  </Pressable>
                  <Pressable style={styles.dpadBtn} onPress={() => moveSelected(GRID_STEP, 0)}>
                    <Ionicons name="chevron-forward" size={22} color="#FFF" />
                  </Pressable>
                </View>
                <View style={styles.dpadRow}>
                  <View style={styles.dpadSpacer} />
                  <Pressable style={styles.dpadBtn} onPress={() => moveSelected(0, GRID_STEP)}>
                    <Ionicons name="chevron-down" size={22} color="#FFF" />
                  </Pressable>
                  <View style={styles.dpadSpacer} />
                </View>
              </View>
              <View style={styles.selInfo}>
                <Text style={styles.selInfoTitle}>{selectedRoom.label ?? selectedRoom.roomId}</Text>
                <Text style={styles.selInfoDetail}>
                  {selectedPresetId ? `${selectedPresetId}` : ''} · {selectedRoom.width}×{selectedRoom.length}m
                </Text>
                <Text style={styles.selInfoDetail}>
                  x={selectedRoom.x.toFixed(1)}  z={selectedRoom.z.toFixed(1)}  yaw={Math.round((selectedRoom.rotationY * 180) / Math.PI)}°
                </Text>
              </View>
            </View>
          )}

          {/* ── Overlap warning ── */}
          {invalid && (
            <View style={styles.warnBar}>
              <Ionicons name="warning" size={14} color="#FFF" />
              <Text style={styles.warnText}>
                {overlaps.map((o) => `${o.roomId} ↔ ${o.otherId}`).join(' · ')}
              </Text>
            </View>
          )}
        </View>

        {/* ── Room Browser ── */}
        <RoomBrowserModal
          visible={browserVisible}
          mode={browserMode}
          currentPresetId={selectedPresetId}
          onClose={() => setBrowserVisible(false)}
          onPick={onBrowserPick}
        />

        {/* ── Rename modal ── */}
        <Modal transparent animationType="fade" visible={renameOpen} onRequestClose={() => setRenameOpen(false)}>
          <View style={styles.modalWrap}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Rinomina stanza</Text>
              <TextInput
                style={styles.modalInput}
                value={renameDraft}
                onChangeText={setRenameDraft}
                placeholder="Es. Camera Alice"
                autoFocus
              />
              <View style={styles.modalRow}>
                <Pressable style={styles.modalSecondary} onPress={() => setRenameOpen(false)}>
                  <Text style={styles.modalSecondaryText}>Annulla</Text>
                </Pressable>
                <Pressable style={styles.modalPrimary} onPress={commitRename}>
                  <Text style={styles.modalPrimaryText}>Conferma</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {/* ── Floor rename modal ── */}
        <Modal transparent animationType="fade" visible={floorRenameOpen} onRequestClose={() => setFloorRenameOpen(false)}>
          <View style={styles.modalWrap}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Rinomina piano</Text>
              <Text style={styles.modalHint}>
                Lascia vuoto per usare il valore di default ({defaultFloorLabel(floorRenameIdx)}).
              </Text>
              <TextInput
                style={styles.modalInput}
                value={floorRenameDraft}
                onChangeText={setFloorRenameDraft}
                placeholder={defaultFloorLabel(floorRenameIdx)}
                autoFocus
              />
              <View style={styles.modalRow}>
                <Pressable style={styles.modalSecondary} onPress={() => setFloorRenameOpen(false)}>
                  <Text style={styles.modalSecondaryText}>Annulla</Text>
                </Pressable>
                <Pressable style={styles.modalPrimary} onPress={commitFloorRename}>
                  <Text style={styles.modalPrimaryText}>Salva</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {/* ── Move-to-floor modal ── */}
        <Modal transparent animationType="fade" visible={moveFloorOpen} onRequestClose={() => setMoveFloorOpen(false)}>
          <View style={styles.modalWrap}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Sposta su un altro piano</Text>
              <ScrollView style={{ maxHeight: 260 }}>
                {floorLabels.map((label, idx) => (
                  <Pressable
                    key={idx}
                    style={[styles.moveRow, activeFloor === idx && styles.moveRowCurrent]}
                    onPress={() => moveToFloor(idx)}
                    disabled={selectedRoom?.floor === idx}
                  >
                    <Ionicons name={selectedRoom?.floor === idx ? 'checkmark-circle' : 'chevron-forward-circle-outline'} size={20} color={selectedRoom?.floor === idx ? '#248A59' : '#333'} />
                    <Text style={[styles.moveRowText, selectedRoom?.floor === idx && { color: '#248A59', fontWeight: '700' }]}>{label}{selectedRoom?.floor === idx ? ' · attuale' : ''}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <Pressable style={styles.modalSecondary} onPress={() => setMoveFloorOpen(false)}>
                <Text style={styles.modalSecondaryText}>Chiudi</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0B0D' },
  canvasWrap: { flex: 1, backgroundColor: '#0A0B0D' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5A50', fontSize: 13, fontWeight: '600' },
  topBar: {
    position: 'absolute', top: 8, left: 8, right: 8, zIndex: 30,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(15,22,20,0.88)', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10,
  },
  iconBtn: { width: 32, height: 32, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1 },
  title: { color: '#7AF0AF', fontSize: 12, fontWeight: '800' },
  subtitle: { color: '#F0EDE3', fontSize: 10, marginTop: 1 },
  syncBadge: { backgroundColor: '#248A59', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  syncBadgeText: { color: '#FFF', fontSize: 10, fontWeight: '700' },
  modeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  modeBtnText: { color: '#FFF', fontWeight: '700', fontSize: 12 },

  floorBar: { position: 'absolute', top: 62, left: 0, right: 0, zIndex: 20 },
  floorPillWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  floorPill: {
    backgroundColor: 'rgba(15,22,20,0.75)', paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: 999, borderWidth: 1, borderColor: 'transparent',
  },
  floorPillActive: { backgroundColor: '#248A59', borderColor: '#7AF0AF' },
  floorPillText: { color: '#F0EDE3', fontSize: 12, fontWeight: '700' },
  floorEditBtn: {
    width: 24, height: 24, borderRadius: 12,
    backgroundColor: 'rgba(15,22,20,0.85)', alignItems: 'center', justifyContent: 'center',
  },
  modalHint: { fontSize: 11, color: '#7A8378', marginBottom: 10, marginTop: -6 },

  undoBar: { position: 'absolute', top: 110, right: 8, zIndex: 20, flexDirection: 'row', gap: 6 },
  undoBtn: { width: 34, height: 34, borderRadius: 8, backgroundColor: 'rgba(15,22,20,0.88)', alignItems: 'center', justifyContent: 'center' },
  undoBtnDisabled: { backgroundColor: 'rgba(15,22,20,0.4)' },

  chipsWrap: { position: 'absolute', top: 108, left: 0, right: 60, zIndex: 15 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(15,22,20,0.75)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderColor: 'transparent' },
  chipActive: { borderColor: '#7AF0AF', backgroundColor: 'rgba(15,22,20,0.92)' },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: '#F0EDE3', fontSize: 11, fontWeight: '600' },

  overviewList: { position: 'absolute', bottom: 20, left: 0, right: 0, zIndex: 15 },
  overviewChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(15,22,20,0.85)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  overviewChipText: { color: '#FFF', fontSize: 12, fontWeight: '700' },

  editTools: { position: 'absolute', top: 150, left: 0, right: 0, zIndex: 15, flexDirection: 'row', paddingHorizontal: 8, gap: 6, flexWrap: 'wrap' },
  editToolBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#248A59', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  editToolText: { color: '#FFF', fontSize: 11, fontWeight: '700' },

  controls: { position: 'absolute', bottom: 16, left: 12, right: 12, zIndex: 20, flexDirection: 'row', gap: 10, alignItems: 'flex-end' },
  dpad: { gap: 6 },
  dpadRow: { flexDirection: 'row', gap: 6 },
  dpadBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center' },
  dpadSpacer: { width: 40, height: 40 },
  selInfo: { flex: 1, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 10, padding: 10 },
  selInfoTitle: { fontSize: 13, fontWeight: '700', color: '#222' },
  selInfoDetail: { fontSize: 11, color: '#555', marginTop: 2 },

  warnBar: { position: 'absolute', top: 190, left: 8, right: 8, zIndex: 15, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#DC5A3E', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  warnText: { color: '#FFF', fontSize: 10, fontWeight: '700', flex: 1 },

  modalWrap: { flex: 1, backgroundColor: '#00000080', justifyContent: 'center', paddingHorizontal: 24 },
  modalCard: { backgroundColor: '#F7F4EC', borderRadius: 14, padding: 18 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: '#25332B', marginBottom: 12 },
  modalInput: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#25332B', marginBottom: 12 },
  modalRow: { flexDirection: 'row', gap: 10 },
  modalPrimary: { flex: 1, backgroundColor: '#248A59', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalPrimaryText: { color: '#FFF', fontWeight: '700' },
  modalSecondary: { flex: 1, backgroundColor: '#EEE7D5', paddingVertical: 12, borderRadius: 10, alignItems: 'center', marginTop: 10 },
  modalSecondaryText: { color: '#3A463D', fontWeight: '700' },
  moveRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F0EAD6' },
  moveRowCurrent: { opacity: 0.9 },
  moveRowText: { fontSize: 14, color: '#25332B' },
});
