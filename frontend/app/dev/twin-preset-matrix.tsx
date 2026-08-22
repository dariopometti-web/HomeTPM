/**
 * Twin V2 — Preset Matrix Bench (D). Route: /dev/twin-preset-matrix
 *
 * Scopo:
 *   Verificare che tutti i 33 preset registrati caricino correttamente
 *   attraverso lo STESSO percorso runtime usato dalla produzione:
 *     Asset.fromModule → downloadAsync → GLTFLoader + MeshoptDecoder
 *     → RoomPresetShell → PresetInner → enhanceGLBMaterials.
 *
 * Modalità:
 *   • Auto-play: uno alla volta, ~5s per preset, avanza automaticamente.
 *   • Manual: pulsanti Prev/Next per ispezione visiva puntuale.
 *   • Summary: al termine (o su richiesta) tabella PASS/FAIL con causa.
 *
 * NOTE:
 *   • Nessun deploy, solo dev screen. NON rimuoviamo questo file dopo il bench:
 *     resta disponibile come regression tool.
 */
/* eslint-disable react/no-unknown-property */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas, useThree, useFrame } from '@react-three/fiber/native';
import { OrbitControls } from '@react-three/drei/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { applyRendererQuality } from '@/src/twin3d/renderer-quality';
import { ROOM_PRESETS } from '@/src/twin3d/editor/room-preset-registry';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { PresetErrorBoundary } from '@/src/twin3d/editor/PresetErrorBoundary';
import { HomeEnvironment } from '@/src/twin3d/editor/HomeEnvironment';
import { useTheme } from '@/src/theme-context';
import type { RoomPlacement } from '@/src/twin3d/types';

const AUTO_STEP_MS = 7000;

type Status = 'pending' | 'loading' | 'pass' | 'fail';

interface Row {
  presetId: string;
  label: string;
  batch: string;
  status: Status;
  errorMsg?: string;
  loadMs?: number;
}

// Ordine stabile: batch cronologici
const PRESET_ORDER = Object.keys(ROOM_PRESETS);

function batchOf(pid: string): string {
  if (['bedroom_01','bedroom_02','dining_01','living_01','living_02','kitchen_01','kitchen_02','kitchen_03','kitchen_04'].includes(pid)) return 'B1';
  if (['kids_bedroom_01','kids_bedroom_02','kids_bedroom_03','kitchen_05','bedroom_03'].includes(pid)) return 'B2';
  if (['studio_01','studio_02','dining_02','dining_03','living_03'].includes(pid)) return 'B3';
  if (['bathroom_01','bathroom_02','dining_04'].includes(pid)) return 'B4';
  if (['storage_01','foyer_01','balcony_01','terrace_01','garden_01','garden_02_pool','garage_01','bathroom_03','laundry_01'].includes(pid)) return 'B5';
  if (['living_04','living_05'].includes(pid)) return 'B6';
  return '?';
}

function makeFakeRoom(pid: string): RoomPlacement {
  const p = ROOM_PRESETS[pid];
  return {
    roomId: `matrix_${pid}`,
    type: p.roomType,
    x: 0, z: 0, rotationY: 0,
    width: p.shellWidth,
    length: p.shellLength,
    height: 2.7,
    label: p.label,
    floor: 0,
  };
}

/**
 * Scene detector: quando l'oggetto <group> con id preset viene montato E
 * contiene almeno una <mesh> discendente diversa dal placeholder shell,
 * consideriamo il preset PASS. Usiamo useFrame per campionare la scena.
 */
function LoadDetector({
  presetId,
  onPass,
  startedAt,
}: {
  presetId: string;
  onPass: (id: string, loadMs: number) => void;
  startedAt: number;
}) {
  const { scene } = useThree();
  const reportedRef = useRef(false);
  useFrame(() => {
    if (reportedRef.current) return;
    // Cerchiamo un mesh discendente che NON sia una shell wall/floor/baseboard
    // → indicatore che il primitive GLB è stato aggiunto in scena.
    let found = false;
    scene.traverse((obj: any) => {
      if (found) return;
      // I primitive GLB Meshy sono <primitive object={gltf.scene}/>
      // e non hanno un userData/name specifico; contiamo i mesh con >100 vertici
      // (le shell walls hanno ~24 vertici — soglia bassa e stabile).
      if (obj.isMesh && obj.geometry?.attributes?.position?.count > 200) {
        found = true;
      }
    });
    if (found) {
      reportedRef.current = true;
      onPass(presetId, Date.now() - startedAt);
    }
  });
  return null;
}

export default function TwinPresetMatrix() {
  const router = useRouter();
  const params = useLocalSearchParams<{ start?: string }>();
  const { dark, colors } = useTheme();
  const initialIdx = Math.max(0, Math.min(PRESET_ORDER.length - 1, Number(params.start ?? 0) || 0));
  const [idx, setIdx] = useState(initialIdx);
  const [autoPlay, setAutoPlay] = useState(true);
  const [rows, setRows] = useState<Row[]>(() =>
    PRESET_ORDER.map((pid) => ({
      presetId: pid,
      label: ROOM_PRESETS[pid].label,
      batch: batchOf(pid),
      status: 'pending' as Status,
    })),
  );
  const [showSummary, setShowSummary] = useState(false);
  const startedAtRef = useRef<number>(Date.now());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentPid = PRESET_ORDER[idx];
  const currentPreset = ROOM_PRESETS[currentPid];

  // Reset started-at when preset changes
  useEffect(() => {
    startedAtRef.current = Date.now();
    // Mark current as loading
    setRows((prev) => prev.map((r) => (r.presetId === currentPid && r.status === 'pending' ? { ...r, status: 'loading' } : r)));
  }, [currentPid]);

  const markPass = useCallback((pid: string, loadMs: number) => {
    setRows((prev) => prev.map((r) => (r.presetId === pid && r.status !== 'pass' ? { ...r, status: 'pass', loadMs } : r)));
  }, []);

  const markFail = useCallback((pid: string, msg: string) => {
    setRows((prev) => prev.map((r) => (r.presetId === pid && r.status !== 'pass' ? { ...r, status: 'fail', errorMsg: msg } : r)));
  }, []);

  // Auto-play advance
  useEffect(() => {
    if (!autoPlay || showSummary) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setRows((prev) => {
        // If still loading after 5s → mark as fail (timeout)
        const cur = prev.find((r) => r.presetId === currentPid);
        if (cur && cur.status === 'loading') {
          // eslint-disable-next-line no-console
          console.warn(`[TwinV2Matrix] timeout for presetId=${currentPid} (no mesh detected in ${AUTO_STEP_MS}ms)`);
          return prev.map((r) => (r.presetId === currentPid ? { ...r, status: 'fail' as Status, errorMsg: 'timeout: no mesh detected in 5s' } : r));
        }
        return prev;
      });
      if (idx < PRESET_ORDER.length - 1) {
        setIdx(idx + 1);
      } else {
        setShowSummary(true);
      }
    }, AUTO_STEP_MS);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [idx, autoPlay, currentPid, showSummary]);

  const passCount = rows.filter((r) => r.status === 'pass').length;
  const failCount = rows.filter((r) => r.status === 'fail').length;
  const pendingCount = rows.filter((r) => r.status === 'pending' || r.status === 'loading').length;

  const room = useMemo(() => makeFakeRoom(currentPid), [currentPid]);

  const bg = dark ? '#0A0B0D' : '#F5F0E6';

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
        {/* Top bar */}
        <View style={[styles.topBar, { backgroundColor: dark ? '#111214' : '#FFFFFF' }]}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={22} color={colors.onSurface} />
          </Pressable>
          <View style={{ flex: 1, marginHorizontal: 12 }}>
            <Text style={[styles.title, { color: colors.onSurface }]}>Preset Matrix Bench</Text>
            <Text style={[styles.subtitle, { color: colors.onSurfaceSecondary }]}>
              {idx + 1}/{PRESET_ORDER.length} · {currentPreset.label}
              {' · '}✓ {passCount} · ✗ {failCount} · … {pendingCount}
            </Text>
          </View>
          <Pressable
            style={[styles.pill, { backgroundColor: autoPlay ? '#248A59' : '#666' }]}
            onPress={() => setAutoPlay((v) => !v)}
          >
            <Text style={styles.pillText}>{autoPlay ? 'AUTO' : 'MANUAL'}</Text>
          </Pressable>
          <Pressable
            style={[styles.pill, { backgroundColor: '#2A4B8F', marginLeft: 6 }]}
            onPress={() => setShowSummary((v) => !v)}
          >
            <Text style={styles.pillText}>{showSummary ? 'BACK' : 'SUMMARY'}</Text>
          </Pressable>
        </View>

        {showSummary ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
            <Text style={[styles.summaryHead, { color: colors.onSurface }]}>
              Result: {passCount}/{PRESET_ORDER.length} PASS · {failCount} FAIL · {pendingCount} PENDING
            </Text>
            {rows.map((r) => (
              <View key={r.presetId} style={[styles.row, { borderColor: dark ? '#222' : '#DDD' }]}>
                <View style={[styles.statusDot, {
                  backgroundColor: r.status === 'pass' ? '#248A59' : r.status === 'fail' ? '#DC5A3E' : r.status === 'loading' ? '#F5A623' : '#888',
                }]} />
                <Text style={[styles.rowBatch, { color: colors.onSurfaceSecondary }]}>{r.batch}</Text>
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={[styles.rowTitle, { color: colors.onSurface }]}>{r.presetId}</Text>
                  <Text style={[styles.rowSub, { color: colors.onSurfaceSecondary }]}>
                    {r.label}{r.loadMs ? ` · ${r.loadMs}ms` : ''}
                  </Text>
                  {r.errorMsg ? (
                    <Text style={styles.rowErr} numberOfLines={3}>{r.errorMsg}</Text>
                  ) : null}
                </View>
              </View>
            ))}
          </ScrollView>
        ) : (
          <View style={{ flex: 1 }}>
            {/* collapsable={false} → previene crash iOS New Architecture */}
            <View style={{ flex: 1 }} collapsable={false}>
              <Canvas
                key={currentPid}
                shadows
                gl={{ antialias: true, alpha: false }}
                onCreated={(s: any) => {
                  applyRendererQuality(s.gl, s.scene);
                }}
                camera={{ position: [4, 4, 6], fov: 45 }}
              >
                <HomeEnvironment enabled dark={dark} />
                <ambientLight intensity={0.5} color="#FFF6E5" />
                <hemisphereLight args={['#FFF2D9', '#8A7458', 0.7]} />
                <directionalLight position={[6, 10, 6]} intensity={1.2} color="#FFF3D8" castShadow />
                <OrbitControls
                  enablePan enableZoom enableRotate enableDamping
                  dampingFactor={0.1}
                  minDistance={2}
                  maxDistance={24}
                  target={[0, 0.8, 0]}
                />
                <Suspense fallback={null}>
                  <PresetErrorBoundary
                    presetId={currentPid}
                    roomId={room.roomId}
                    debug
                    onError={(info) => markFail(info.presetId ?? currentPid, info.message)}
                  >
                    <RoomPresetShell
                      room={room}
                      presetId={currentPid}
                      lod="lod1"
                      hideCeiling
                    />
                    <LoadDetector presetId={currentPid} onPass={markPass} startedAt={startedAtRef.current} />
                  </PresetErrorBoundary>
                </Suspense>
              </Canvas>
              {rows.find((r) => r.presetId === currentPid)?.status === 'loading' && (
                <View style={styles.loadingOverlay} pointerEvents="none">
                  <ActivityIndicator color={colors.brandPrimary} />
                </View>
              )}
            </View>

            {/* Nav bar */}
            <View style={[styles.navBar, { backgroundColor: dark ? '#111214' : '#FFFFFF' }]}>
              <Pressable
                style={styles.navBtn}
                onPress={() => { setAutoPlay(false); setIdx(Math.max(0, idx - 1)); }}
                disabled={idx === 0}
              >
                <Ionicons name="chevron-back" size={20} color={idx === 0 ? '#555' : colors.onSurface} />
                <Text style={[styles.navBtnText, { color: idx === 0 ? '#555' : colors.onSurface }]}>Prev</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={[styles.centerLabel, { color: colors.onSurface }]}>
                  {currentPreset.label}
                </Text>
                <Text style={[styles.centerSub, { color: colors.onSurfaceSecondary }]}>
                  {currentPid} · shell {currentPreset.shellWidth}×{currentPreset.shellLength}m
                </Text>
              </View>
              <Pressable
                style={styles.navBtn}
                onPress={() => { setAutoPlay(false); if (idx < PRESET_ORDER.length - 1) setIdx(idx + 1); else setShowSummary(true); }}
              >
                <Text style={[styles.navBtnText, { color: colors.onSurface }]}>Next</Text>
                <Ionicons name="chevron-forward" size={20} color={colors.onSurface} />
              </Pressable>
            </View>
          </View>
        )}
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#22222220' },
  title: { fontSize: 14, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 2 },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillText: { color: '#FFF', fontSize: 11, fontWeight: '700' },
  navBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#22222220' },
  navBtn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6 },
  navBtnText: { fontSize: 13, fontWeight: '600' },
  centerLabel: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  centerSub: { fontSize: 10, textAlign: 'center', marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8, borderBottomWidth: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5, marginRight: 8 },
  rowBatch: { fontSize: 11, fontWeight: '700', width: 24, marginTop: 2 },
  rowTitle: { fontSize: 13, fontWeight: '700' },
  rowSub: { fontSize: 11, marginTop: 1 },
  rowErr: { fontSize: 11, color: '#DC5A3E', marginTop: 2 },
  summaryHead: { fontSize: 15, fontWeight: '800', marginBottom: 10 },
  loadingOverlay: { position: 'absolute', top: 12, right: 12 },
});
