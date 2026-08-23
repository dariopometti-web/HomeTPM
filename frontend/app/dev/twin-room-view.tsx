/**
 * Twin V2 — Room View (S4).
 * Route: /dev/twin-room-view?roomId=...&returnFloor=...
 *
 * Shows ONE room in isolation:
 *   • Camera auto-fits the room bbox on mount
 *   • RoomPresetShell renders the room without shared-wall dedup
 *   • DeviceMarker3D shown ONLY for devices actually registered by the user
 *     (via user-devices.ts) AND whose anchor is present in the preset.
 *   • Back button returns to /dev/twin-3d-multiroom preserving the floor
 *     that was active in the Overview (via ?returnFloor=<n>).
 */
/* eslint-disable react/no-unknown-property */
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Alert, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Canvas } from '@react-three/fiber/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { applyRendererQuality } from '@/src/twin3d/renderer-quality';
import { HomeEnvironment } from '@/src/twin3d/editor/HomeEnvironment';
import { TwinCameraControls } from '@/src/twin3d/editor/TwinCameraControls';
import { useTheme } from '@/src/theme-context';
import { RoomPresetShell } from '@/src/twin3d/editor/RoomPresetShell';
import { PresetErrorBoundary } from '@/src/twin3d/editor/PresetErrorBoundary';
import { getPreset } from '@/src/twin3d/editor/room-preset-registry';
import { loadHomeConfig, floorLabelFor, type HomeConfig } from '@/src/twin3d/home-config-storage';
import { autoLayout } from '@/src/twin3d/auto-layout';
import type { RoomPlacement } from '@/src/twin3d/types';
import { DeviceMarker3D } from '@/src/twin3d/DeviceMarker3D';
import { getPresetAnchors } from '@/src/twin3d/device-anchors';
import { getUserDevicesForRoom, type UserDevice } from '@/src/twin3d/user-devices';
import { fetchAppliancesForRoom, resolveMarkers, type ResolvedMarker } from '@/src/twin3d/TwinDevicesAdapter';

// Camera controller unificato → TwinCameraControls (camera-controls@3.1.0)

export default function TwinRoomView() {
  const router = useRouter();
  const params = useLocalSearchParams<{ roomId?: string; returnFloor?: string }>();
  const roomId = String(params.roomId || '');
  const returnFloor = params.returnFloor ? String(params.returnFloor) : '';
  const { dark } = useTheme();

  const [loading, setLoading] = useState(true);
  const [cfg, setCfg] = useState<HomeConfig | null>(null);
  const [placement, setPlacement] = useState<RoomPlacement | null>(null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [userDevices, setUserDevices] = useState<UserDevice[]>([]);

  useEffect(() => {
    (async () => {
      const c = await loadHomeConfig();
      setCfg(c);
      if (!c || !roomId) { setLoading(false); return; }
      const userRoom = c.rooms.find((r) => r.roomId === roomId);
      if (!userRoom) { setLoading(false); return; }
      setPresetId(userRoom.presetId);
      const placements = (c.placements && c.placements.length === c.rooms.length) ? c.placements : autoLayout(c.rooms);
      const p = placements.find((pp) => pp.roomId === roomId) ?? null;
      if (p) setPlacement({ ...p, x: 0, z: 0, rotationY: 0 });

      // Real appliances first. Use the HomeTPM linkedRoomId if the user
      // wired one in via /twin-onboarding; otherwise try the twin roomId as
      // a legacy fallback (some early accounts were seeded with matching IDs).
      // In production the DEV mock is HARD-DISABLED — we NEVER show made-up
      // devices to real users. See __DEV__ guard below.
      let real: UserDevice[] = [];
      const homeTpmRoomId = userRoom.linkedRoomId ?? roomId;
      try {
        real = await fetchAppliancesForRoom(homeTpmRoomId);
      } catch { real = []; }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const isDev = typeof (globalThis as any).__DEV__ !== 'undefined' && (globalThis as any).__DEV__;
      if (real.length > 0) {
        setUserDevices(real);
      } else if (isDev) {
        // DEV surface only — the /dev/* routes still use the seeded mock so
        // the QA harness works even without HomeTPM room-id mapping.
        setUserDevices(getUserDevicesForRoom(roomId));
      } else {
        setUserDevices([]);
      }
      setLoading(false);
    })();
  }, [roomId]);

  const anchors = useMemo(() => (presetId ? getPresetAnchors(presetId) : []), [presetId]);
  const resolved = useMemo<ResolvedMarker[]>(
    () => resolveMarkers(anchors, userDevices),
    [anchors, userDevices],
  );

  const handleBack = useCallback(() => {
    if (returnFloor) {
      router.replace({ pathname: '/twin-overview', params: { floor: returnFloor } });
    } else {
      router.replace('/twin-overview');
    }
  }, [router, returnFloor]);

  const onMarkerPress = useCallback((device: UserDevice) => {
    // Production: navigate to the canonical Appliance Detail (`/appliance/[id]`).
    // DEV: some seeded mocks use synthetic ids (dev_*) — show a fallback Alert
    // so QA doesn't 404 on the appliance route.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isDev = typeof (globalThis as any).__DEV__ !== 'undefined' && (globalThis as any).__DEV__;
    if (isDev && device.id.startsWith('dev_')) {
      const nextMaint = device.upcomingMaintenances?.[0];
      Alert.alert(
        `${device.brand ?? ''} ${device.model ?? ''}`.trim() || device.deviceType,
        nextMaint
          ? `${nextMaint.title}\nProssima manutenzione: ${nextMaint.dueDate}${nextMaint.daysLeft !== undefined ? ` (${nextMaint.daysLeft} giorni)` : ''}`
          : 'Nessuna manutenzione pianificata',
        [{ text: 'Ok' }],
      );
      return;
    }
    router.push({ pathname: '/appliance/[id]', params: { id: device.id } } as any);
  }, [router]);

  if (loading) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.loading}>
          <ActivityIndicator size="large" color="#248A59" />
          <Text style={styles.loadingText}>Carico la stanza…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!placement || !presetId) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.header}>
          <Pressable style={styles.iconBtn} onPress={handleBack}>
            <Ionicons name="chevron-back" size={20} color="#FFF" />
          </Pressable>
          <View style={styles.titleBox}>
            <Text style={styles.title}>Stanza non trovata</Text>
            <Text style={styles.subtitle}>id: {roomId || '(nessuno)'}</Text>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const preset = getPreset(presetId);
  const span = Math.max(placement.width, placement.length, 3);
  const displayName = placement.label || preset?.label || presetId;
  const floorLabel = cfg ? floorLabelFor(cfg, cfg.rooms.find((r) => r.roomId === roomId)?.floor ?? 0) : '';

  return (
    <GestureHandlerRootView style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* collapsable={false} → previene crash iOS New Architecture
         *  (GLView smontato/rimontato da View flattening). */}
        <View style={styles.canvasWrap} collapsable={false}>
          <Canvas
            shadows
            gl={{ antialias: true, alpha: false }}
            onCreated={(s: any) => {
              try {
                if (Platform.OS === 'web') {
                  const w: any = (globalThis as any).window;
                  const target = Math.min(2, (w && w.devicePixelRatio) || 2);
                  s.gl.setPixelRatio(target);
                }
              } catch { /* ignore */ }
              applyRendererQuality(s.gl, s.scene);
            }}
          >
            <HomeEnvironment enabled dark={dark} />
            <TwinCameraControls
              bbox={{
                minX: -placement.width / 2,
                maxX: placement.width / 2,
                minZ: -placement.length / 2,
                maxZ: placement.length / 2,
              }}
              mode="room"
            />
            <ambientLight intensity={0.75} color="#FFF8EC" />
            <hemisphereLight args={['#FFF4DE', '#5A4C36', 1.15]} />
            <directionalLight position={[6, 12, 6]} intensity={1.4} color="#FFF3D8" />
            <directionalLight position={[-6, 10, -4]} intensity={0.55} color="#D4E0F0" />
            <Suspense fallback={null}>
              <PresetErrorBoundary roomId={placement.roomId}>
                <RoomPresetShell
                  room={placement}
                  presetId={presetId}
                  lod="lod0"
                  selected={false}
                  hideCeiling={true}
                  cutawayEnabled={true}
                />
              </PresetErrorBoundary>
              {/* Device markers — resolved from HomeTPM appliances via the
               *  TwinDevicesAdapter. Multi-device support: same-type devices
               *  are laid out along -Z with 0.18m spacing to avoid overlap. */}
              {resolved.map(({ anchor, device }) => (
                <DeviceMarker3D
                  key={device.id}
                  anchor={anchor}
                  device={device}
                  onPress={onMarkerPress}
                />
              ))}
            </Suspense>
          </Canvas>

          <View style={styles.header}>
            <Pressable style={styles.iconBtn} onPress={handleBack}>
              <Ionicons name="chevron-back" size={20} color="#FFF" />
            </Pressable>
            <View style={styles.titleBox}>
              <Text style={styles.title}>{displayName}</Text>
              <Text style={styles.subtitle}>
                {preset?.label}{floorLabel ? ` · ${floorLabel}` : ''}{resolved.length ? ` · ${resolved.length} dispositiv${resolved.length === 1 ? 'o' : 'i'}` : ' · nessun dispositivo'}
              </Text>
            </View>
          </View>
        </View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F0EAD6' },
  canvasWrap: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#4A5A50', fontSize: 13, fontWeight: '600' },
  header: {
    position: 'absolute', top: 8, left: 8, right: 8, zIndex: 20,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(15,22,20,0.88)', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10,
  },
  iconBtn: {
    width: 32, height: 32, borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center',
  },
  titleBox: { flex: 1 },
  title: { color: '#7AF0AF', fontSize: 13, fontWeight: '800' },
  subtitle: { color: '#F0EDE3', fontSize: 10, marginTop: 2 },
});
