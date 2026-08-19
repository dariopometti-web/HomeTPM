/**
 * Home Composition POC — Digital Twin V2 (iter 52)
 * Route: /dev/twin-3d-multiroom
 *
 * POC completo:
 *   1. Onboarding: layout compatto auto-generato dai preset selezionati
 *   2. Overview: casa assemblata con muri condivisi dedup (deterministica)
 *   3. Edit Mode: drag/rotate/snap-to-grid + validazione overlap live
 *
 * Architettura:
 *   • RoomPlacement = trasformazione mondo (x, z, rotationY, w, l)
 *   • RoomPreset    = trasformazione locale (defaultYawInShell, offsetXZ)
 *   • Shared walls  = skipWalls() dedup deterministico → nessun z-fighting
 */
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unknown-property */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useThree } from '@react-three/fiber/native';
import { OrbitControls } from '@react-three/drei/native';
import * as THREE from 'three';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { applyRendererQuality } from '@/src/twin3d/renderer-quality';
import type { RoomPlacement } from '@/src/twin3d/types';
import { getPreset } from '@/src/twin3d/editor/room-preset-registry';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { useHistory } from '@/src/twin3d/editor/use-history';
import { PresetErrorBoundary } from '@/src/twin3d/editor/PresetErrorBoundary';
import {
  generateOnboardingLayout, snap, isValidPlacement,
  findOverlaps, skipWalls, roomAABB, GRID_STEP,
} from '@/src/twin3d/editor/layout-utils';
import { loadHomeConfig, syncHomeConfig, type HomeConfig, type UserRoom } from '@/src/twin3d/home-config-storage';
import { autoLayout } from '@/src/twin3d/auto-layout';

// ── DEV fallback layout (only used when NO onboarding has been saved) ──
// Explicitly labelled as DEV so we can spot it if it ever leaks in prod.
const POC_PRESETS = ['living_02', 'kitchen_03', 'bedroom_03', 'kids_bedroom_01', 'dining_01'] as const;

function buildDevFallbackLayout(): { placements: RoomPlacement[]; presetIds: Record<string, string>; homeName: string; source: 'dev_fallback' } {
  const inputs = POC_PRESETS.map((id) => {
    const p = getPreset(id)!;
    return { presetId: id, roomType: p.roomType, shellWidth: p.shellWidth, shellLength: p.shellLength, label: p.label };
  });
  const placements = generateOnboardingLayout(inputs);
  const presetIds: Record<string, string> = {};
  for (const r of placements) {
    // roomId format: room_<presetId>_<idx>
    const parts = r.roomId.split('_');
    const idx = parts.length - 1;
    const presetId = parts.slice(1, idx).join('_');
    presetIds[r.roomId] = presetId;
  }
  return { placements, presetIds, homeName: 'DEV Fallback', source: 'dev_fallback' };
}

/**
 * Bridge from HomeConfig (onboarding shape) → editor shape.
 * Guarantees the presetIds map is populated by userRoom.presetId (NOT parsed
 * from roomId), so custom `displayName` and stable roomIds survive.
 */
function homeConfigToEditor(cfg: HomeConfig): { placements: RoomPlacement[]; presetIds: Record<string, string>; homeName: string; source: 'onboarding' } {
  // Prefer server-cached placements if present (avoid re-running autoLayout).
  const base = (cfg.placements && cfg.placements.length === cfg.rooms.length)
    ? cfg.placements
    : autoLayout(cfg.rooms);
  // Map: overlay displayName + color onto placement (autoLayout may miss them).
  const byId = new Map<string, UserRoom>();
  for (const r of cfg.rooms) byId.set(r.roomId, r);
  const placements: RoomPlacement[] = base.map((p) => ({
    ...p,
    label: byId.get(p.roomId)?.displayName ?? p.label ?? p.roomId,
  }));
  const presetIds: Record<string, string> = {};
  for (const r of cfg.rooms) presetIds[r.roomId] = r.presetId;
  return { placements, presetIds, homeName: cfg.homeName, source: 'onboarding' };
}

// ── Grid & UI helpers ──────────────────────────────────────────────────
function Grid({ size = 30 }: { size?: number }) {
  const divisions = size * 2;
  return (
    <gridHelper args={[size, divisions, '#88AA9922', '#88AA9911']} position={[0, 0.001, 0]} />
  );
}

function HomeScene({
  rooms, presetIds, selectedId, editMode, hideCeilings,
}: {
  rooms: RoomPlacement[];
  presetIds: Record<string, string>;
  selectedId: string | null;
  editMode: boolean;
  hideCeilings: boolean;
}) {
  const skip = useMemo(() => skipWalls(rooms), [rooms]);
  const { scene } = useThree();
  React.useEffect(() => {
    scene.background = new THREE.Color(editMode ? '#EAE6DA' : '#DCD3BF');
  }, [editMode, scene]);
  return (
    <>
      <ambientLight intensity={0.5} color="#FFF6E5" />
      <hemisphereLight args={['#FFF2D9', '#8A7458', 0.85]} />
      <directionalLight
        position={[10, 18, 10]} intensity={1.3} color="#FFF3D8" castShadow
        shadow-mapSize-width={2048} shadow-mapSize-height={2048}
        shadow-camera-left={-20} shadow-camera-right={20}
        shadow-camera-top={20} shadow-camera-bottom={-20}
        shadow-camera-near={0.5} shadow-camera-far={60}
      />
      <directionalLight position={[-8, 12, -6]} intensity={0.3} color="#D4E0F0" />
      {editMode && <Grid size={40} />}
      <Suspense fallback={null}>
        {rooms.map((r) => (
          <PresetErrorBoundary key={r.roomId} roomId={r.roomId}>
            <RoomPresetShell
              room={r}
              presetId={presetIds[r.roomId]}
              skipSides={skip.get(r.roomId)}
              lod="lod1"
              selected={r.roomId === selectedId}
              hideCeiling={hideCeilings || editMode}
            />
          </PresetErrorBoundary>
        ))}
      </Suspense>
    </>
  );
}

// ── Camera controller: overview vs edit (top-down) ──────────────────────
function CameraFit({ rooms, mode }: { rooms: RoomPlacement[]; mode: 'overview'|'edit' }) {
  const { camera } = useThree();
  const controls = useRef<any>(null);
  const target = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const r of rooms) {
      const b = roomAABB(r);
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const w = maxX - minX, l = maxZ - minZ;
    const maxDim = Math.max(w, l, 6);
    return { cx, cz, maxDim };
  }, [rooms]);
  React.useEffect(() => {
    if (mode === 'edit') {
      // Top-down orthogonal-ish
      camera.position.set(target.cx, target.maxDim * 1.6, target.cz + 0.01);
    } else {
      camera.position.set(target.cx + target.maxDim * 0.7, target.maxDim * 0.9, target.cz + target.maxDim * 1.1);
    }
    if (controls.current) {
      controls.current.target.set(target.cx, 0, target.cz);
      controls.current.update();
    }
  }, [mode, target, camera]);
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan enableZoom enableRotate={mode === 'overview'} enableDamping
      minDistance={4} maxDistance={60}
      maxPolarAngle={mode === 'edit' ? 0.001 : Math.PI/2.05}
      minPolarAngle={mode === 'edit' ? 0 : 0}
    />
  );
}

// ── Component ─────────────────────────────────────────────────────────
export default function TwinMultiRoomPOC() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [homeName, setHomeName] = useState<string>('Home Overview');
  const [source, setSource] = useState<'onboarding' | 'dev_fallback'>('dev_fallback');
  const [initialPresetIds, setInitialPresetIds] = useState<Record<string, string>>({});
  const [rooms, setRooms, history] = useHistory<RoomPlacement[]>([]);
  const [syncBadge, setSyncBadge] = useState<string | null>(null);

  // Load real HomeConfig on mount (backend sync → local fallback → DEV fallback)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1) Try backend sync (populates AsyncStorage if server has newer data)
      let cfg: HomeConfig | null = null;
      try {
        const outcome = await syncHomeConfig();
        if (outcome.status === 'ok' || outcome.status === 'conflict_resolved' || outcome.status === 'offline') {
          cfg = outcome.config;
          if (outcome.status === 'offline') setSyncBadge('Offline');
          if (outcome.status === 'conflict_resolved') setSyncBadge('Conflitto risolto');
        }
      } catch { /* ignore, we'll fall back to local */ }

      // 2) If still nothing, try local
      if (!cfg) cfg = await loadHomeConfig();

      if (cancelled) return;

      if (cfg && cfg.rooms.length > 0) {
        const editor = homeConfigToEditor(cfg);
        setInitialPresetIds(editor.presetIds);
        setHomeName(editor.homeName);
        setSource(editor.source);
        setRooms(editor.placements);
      } else {
        const dev = buildDevFallbackLayout();
        setInitialPresetIds(dev.presetIds);
        setHomeName(dev.homeName);
        setSource(dev.source);
        setRooms(dev.placements);
      }
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const [presetIds, setPresetIds] = useState<Record<string, string>>({});
  useEffect(() => { setPresetIds(initialPresetIds); }, [initialPresetIds]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [savedLayout, setSavedLayout] = useState<RoomPlacement[] | null>(null);

  const overlaps = useMemo(() => findOverlaps(rooms), [rooms]);
  const invalid = overlaps.length > 0;

  const selectedRoom = rooms.find((r) => r.roomId === selectedId);

  const moveSelected = useCallback((dx: number, dz: number) => {
    if (!selectedRoom) return;
    const candidate = { ...selectedRoom, x: snap(selectedRoom.x + dx), z: snap(selectedRoom.z + dz) };
    const others = rooms.filter((r) => r.roomId !== selectedRoom.roomId);
    if (!isValidPlacement(candidate, others)) return;
    setRooms((rs) => rs.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)));
  }, [rooms, selectedRoom]);

  const rotateSelected = useCallback(() => {
    if (!selectedRoom) return;
    const candidate = { ...selectedRoom, rotationY: (selectedRoom.rotationY + Math.PI / 2) % (Math.PI * 2) };
    const others = rooms.filter((r) => r.roomId !== selectedRoom.roomId);
    if (!isValidPlacement(candidate, others)) {
      Alert.alert('Rotazione bloccata', 'La rotazione causerebbe una sovrapposizione con un\'altra stanza.');
      return;
    }
    setRooms((rs) => rs.map((r) => (r.roomId === selectedRoom.roomId ? candidate : r)));
  }, [rooms, selectedRoom]);

  const resetLayout = useCallback(async () => {
    // Reload from persistent storage (backend or local)
    const cfg = await loadHomeConfig();
    if (cfg && cfg.rooms.length > 0) {
      const editor = homeConfigToEditor(cfg);
      setInitialPresetIds(editor.presetIds);
      setRooms(editor.placements);
    } else {
      const dev = buildDevFallbackLayout();
      setInitialPresetIds(dev.presetIds);
      setRooms(dev.placements);
    }
    setSelectedId(null);
    setSavedLayout(null);
  }, []);

  const saveAndExitEdit = useCallback(() => {
    if (invalid) {
      Alert.alert('Layout non valido', 'Ci sono sovrapposizioni tra stanze. Correggi prima di salvare.');
      return;
    }
    setSavedLayout(rooms);
    setEditMode(false);
    setSelectedId(null);
  }, [rooms, invalid]);

  if (loading) {
    return (
      <SafeAreaView style={styles.root} edges={['top','bottom']}>
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color="#248A59" />
          <Text style={styles.loadingText}>Carico la tua casa…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top','bottom']}>
        <View style={styles.canvasWrap}>
          <Canvas
            shadows
            gl={{ antialias: true, alpha: false }}
            onCreated={(s: any) => {
              // Retina-safe DPR: set via imperative API (native Canvas types don't expose `dpr` prop).
              try {
                const w: any = (globalThis as any).window;
                const target = Math.min(2, (w && w.devicePixelRatio) || 2);
                s.gl.setPixelRatio(target);
              } catch { /* ignore */ }
              applyRendererQuality(s.gl, s.scene);
            }}
          >
            <CameraFit rooms={rooms} mode={editMode ? 'edit' : 'overview'} />
            <HomeScene
              rooms={rooms}
              presetIds={presetIds}
              selectedId={selectedId}
              editMode={editMode}
              hideCeilings={editMode}
            />
          </Canvas>

          {/* Top-bar */}
          <View style={styles.topBar}>
            <Pressable style={styles.iconBtn} onPress={() => router.back()}>
              <Ionicons name="chevron-back" size={20} color="#FFF" />
            </Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>
                {editMode ? 'Edit Mode' : homeName}
              </Text>
              <Text style={styles.subtitle}>
                {rooms.length} stanze · h=2.70m · grid {GRID_STEP}m {invalid ? `· ⚠ ${overlaps.length} overlap` : '· ✓ valido'}{source === 'dev_fallback' ? ' · DEV FALLBACK' : ''}{syncBadge ? ` · ${syncBadge}` : ''}
              </Text>
            </View>
            <Pressable
              style={[styles.modeBtn, { backgroundColor: editMode ? '#DC5A3E' : '#248A59' }]}
              onPress={() => (editMode ? saveAndExitEdit() : setEditMode(true))}
            >
              <Ionicons name={editMode ? 'checkmark' : 'construct'} size={16} color="#FFF" />
              <Text style={styles.modeBtnText}>{editMode ? 'Salva' : 'Modifica'}</Text>
            </Pressable>
          </View>

          {/* Undo / Redo — visible only in edit mode */}
          {editMode && (
            <View style={styles.undoBar}>
              <Pressable
                style={[styles.undoBtn, !history.canUndo && styles.undoBtnDisabled]}
                onPress={() => history.canUndo && history.undo()}
                accessibilityLabel="Undo"
              >
                <Ionicons name="arrow-undo" size={16} color={history.canUndo ? '#FFF' : '#888'} />
              </Pressable>
              <Pressable
                style={[styles.undoBtn, !history.canRedo && styles.undoBtnDisabled]}
                onPress={() => history.canRedo && history.redo()}
                accessibilityLabel="Redo"
              >
                <Ionicons name="arrow-redo" size={16} color={history.canRedo ? '#FFF' : '#888'} />
              </Pressable>
            </View>
          )}

          {/* Room chips (selection) — visible only in edit mode */}
          {editMode && (
            <View style={styles.chipsWrap}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8 }}>
                {rooms.map((r) => (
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

          {/* Edit controls (D-pad + rotate + reset) */}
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
                  x={selectedRoom.x.toFixed(1)}  z={selectedRoom.z.toFixed(1)}
                </Text>
                <Text style={styles.selInfoDetail}>
                  yaw={Math.round((selectedRoom.rotationY * 180) / Math.PI)}°  ·  {selectedRoom.width}×{selectedRoom.length}m
                </Text>
                <Pressable style={styles.resetBtn} onPress={resetLayout}>
                  <Ionicons name="refresh-circle-outline" size={14} color="#666" />
                  <Text style={styles.resetBtnText}>Ripristina layout</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Overlap warning banner */}
          {invalid && (
            <View style={styles.warnBar}>
              <Ionicons name="warning" size={14} color="#FFF" />
              <Text style={styles.warnText}>
                {overlaps.map((o) => `${o.roomId} ↔ ${o.otherId} (${o.areaM2}m²)`).join(' · ')}
              </Text>
            </View>
          )}

          {/* Save badge (transient) */}
          {savedLayout && !editMode && (
            <View style={styles.savedBadge}>
              <Ionicons name="checkmark-circle" size={14} color="#FFF" />
              <Text style={styles.savedText}>Layout salvato</Text>
            </View>
          )}
        </View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#DCD3BF' },
  canvasWrap: { flex: 1 },
  topBar: {
    position: 'absolute', top: 8, left: 8, right: 8, zIndex: 20,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(15,22,20,0.88)', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10,
  },
  iconBtn: { width: 32, height: 32, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1 },
  title: { color: '#7AF0AF', fontSize: 12, fontWeight: '800' },
  subtitle: { color: '#F0EDE3', fontSize: 10, marginTop: 1 },
  modeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  modeBtnText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  undoBar: {
    position: 'absolute', top: 60, right: 8, zIndex: 20,
    flexDirection: 'row', gap: 6,
  },
  undoBtn: {
    width: 34, height: 34, borderRadius: 8, backgroundColor: 'rgba(15,22,20,0.88)',
    alignItems: 'center', justifyContent: 'center',
  },
  undoBtnDisabled: { backgroundColor: 'rgba(15,22,20,0.4)' },
  chipsWrap: { position: 'absolute', top: 68, left: 8, right: 8, zIndex: 20 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(15,22,20,0.75)', borderRadius: 999,
    paddingHorizontal: 12, paddingVertical: 7, marginRight: 6,
    borderWidth: 1, borderColor: 'transparent',
  },
  chipActive: { borderColor: '#7AF0AF', backgroundColor: 'rgba(15,22,20,0.92)' },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: '#F0EDE3', fontSize: 11, fontWeight: '600' },
  controls: {
    position: 'absolute', bottom: 16, left: 12, right: 12, zIndex: 20,
    flexDirection: 'row', gap: 10, alignItems: 'flex-end',
  },
  dpad: { gap: 6 },
  dpadRow: { flexDirection: 'row', gap: 6 },
  dpadBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#248A59', alignItems: 'center', justifyContent: 'center' },
  dpadSpacer: { width: 40, height: 40 },
  selInfo: { flex: 1, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 10, padding: 10 },
  selInfoTitle: { fontSize: 13, fontWeight: '700', color: '#222' },
  selInfoDetail: { fontSize: 11, color: '#555', marginTop: 2 },
  resetBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 },
  resetBtnText: { color: '#666', fontSize: 11, fontWeight: '600' },
  warnBar: {
    position: 'absolute', top: 110, left: 8, right: 8, zIndex: 15,
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#DC5A3E', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
  },
  warnText: { color: '#FFF', fontSize: 10, fontWeight: '700', flex: 1 },
  savedBadge: {
    position: 'absolute', top: 68, right: 8, zIndex: 15,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#248A59', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999,
  },
  savedText: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5A50', fontSize: 13, fontWeight: '600' },
});
