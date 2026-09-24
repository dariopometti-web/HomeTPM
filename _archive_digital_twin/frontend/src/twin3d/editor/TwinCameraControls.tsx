/**
 * TwinCameraControls — Twin V2 premium camera (POST-AUDIT).
 *
 * Su iOS/Android nativo → usa `CameraControls` (drei/native, wrapping di
 * camera-controls@3.1.0). Fluidità premium: damping, smoothTime, touch mapping.
 * Su web (React Native Web preview) → fallback `OrbitControls` (evita bug noto
 * `domElement.setAttribute is not a function` di camera-controls@3.x su
 * fiber-native web-canvas).
 *
 * L'API è identica per il chiamante: `<TwinCameraControls bbox mode enabled />`.
 * NON modificare la dipendenza camera-controls@3.1.0 (pinnata da resolutions
 * per compatibilità EAS build — vedi handoff note).
 */
/* eslint-disable @typescript-eslint/no-explicit-any, react/no-unknown-property */
import React, { useEffect, useMemo, useRef } from 'react';
import { Platform } from 'react-native';
import { CameraControls, OrbitControls } from '@react-three/drei/native';
import { useThree } from '@react-three/fiber/native';
import { ck } from '../twin-checkpoints';

export type TwinCameraMode = 'overview' | 'edit' | 'room';

interface Props {
  bbox: { minX: number; maxX: number; minZ: number; maxZ: number };
  mode: TwinCameraMode;
  enabled?: boolean;
  skipInitialFit?: boolean;
}

export function TwinCameraControls(props: Props) {
  // POST-NATIVE-CRASH-AUDIT decision:
  //   OrbitControls è ora il DEFAULT anche su native. Motivo: crash nativo
  //   iOS su Build 138 durante mount Twin V2. `camera-controls@3.1.0` è un
  //   sospetto (pinnato da resolutions, non modificato). Fino a evidenza
  //   contraria dal `/dev/twin-crash-log` diagnostico persistito,
  //   OrbitControls (nativo three.js/drei) è la scelta sicura.
  //
  //   Per ri-abilitare camera-controls su native (dopo che il crash è
  //   stato risolto), settare EXPO_PUBLIC_TWIN_V2_USE_CAMERA_CONTROLS=1.
  const useNativeCameraCtrl = process.env.EXPO_PUBLIC_TWIN_V2_USE_CAMERA_CONTROLS === '1';
  const forceOrbitViaFlag = process.env.EXPO_PUBLIC_TWIN_V2_FORCE_ORBIT === '1';
  if (Platform.OS === 'web' || forceOrbitViaFlag || !useNativeCameraCtrl) {
    return <TwinCameraControlsWeb {...props} />;
  }
  return <TwinCameraControlsNative {...props} />;
}

// ── NATIVE (iOS/Android) → camera-controls@3.1.0 via drei ──────────────
function TwinCameraControlsNative({ bbox, mode, enabled = true, skipInitialFit = false }: Props) {
  const controls = useRef<any>(null);
  const fittedForBBoxRef = useRef<string>('');

  useEffect(() => {
    ck('camera:native-mount', { mode });
    return () => {
      ck('camera:native-unmount');
    };
  }, []);

  useEffect(() => {
    if (!controls.current) {
      // eslint-disable-next-line no-console
      ck('camera:fit-skipped (controls.current null)');
      return;
    }
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cz = (bbox.minZ + bbox.maxZ) / 2;
    const w = Math.max(bbox.maxX - bbox.minX, 3);
    const d = Math.max(bbox.maxZ - bbox.minZ, 3);
    const maxDim = Math.max(w, d);

    const key = `${mode}:${cx.toFixed(2)}:${cz.toFixed(2)}:${maxDim.toFixed(2)}`;
    if (skipInitialFit && fittedForBBoxRef.current === '') {
      fittedForBBoxRef.current = key;
      return;
    }
    if (fittedForBBoxRef.current === key) return;
    fittedForBBoxRef.current = key;
    // eslint-disable-next-line no-console
    ck('camera:fit-apply', { mode, cx, cz, maxDim });

    const cc: any = controls.current;
    try {
      cc.minDistance = Math.max(1.2, maxDim * 0.35);
      cc.maxDistance = Math.max(20, maxDim * 3.5);

      if (mode === 'edit') {
        cc.polarAngle = 0.001;
        cc.minPolarAngle = 0;
        cc.maxPolarAngle = 0.001;
        cc.setLookAt(cx, maxDim * 1.6, cz + 0.01, cx, 0, cz, true);
      } else if (mode === 'room') {
        cc.minPolarAngle = Math.PI * 0.12;
        cc.maxPolarAngle = Math.PI * 0.48;
        const dist = Math.max(maxDim * 1.35, 3.2);
        cc.setLookAt(dist * 0.85, dist * 0.75, dist * 1.05, 0, 0.8, 0, true);
      } else {
        cc.minPolarAngle = Math.PI * 0.08;
        cc.maxPolarAngle = Math.PI * 0.48;
        cc.setLookAt(
          cx + maxDim * 0.75,
          Math.max(maxDim * 0.95, 6),
          cz + maxDim * 1.15,
          cx,
          0.4,
          cz,
          true,
        );
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[TwinV2/ck] camera:fit-fail', (e as Error).message);
    }
  }, [bbox, mode, skipInitialFit]);

  useEffect(() => {
    const cc: any = controls.current;
    if (!cc) {
      // eslint-disable-next-line no-console
      ck('camera:setup-skipped (controls null)');
      return;
    }
    // eslint-disable-next-line no-console
    ck('camera:setup-start');
    // Difese: setup può fallire se il ref è pronto ma alcune proprietà sono
    // ancora undefined. NON crashare la scene per il feel touch premium.
    try {
      cc.smoothTime = 0.25;
      cc.draggingSmoothTime = 0.10;
      cc.azimuthRotateSpeed = 0.6;
      cc.polarRotateSpeed = 0.6;
      cc.dollySpeed = 0.85;
      cc.truckSpeed = 1.4;
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[TwinV2/ck] camera:setup-speeds-fail', (e as Error).message);
    }
    try {
      if (cc.touches) {
        cc.touches.one = 1;  // ROTATE
        cc.touches.two = 8;  // DOLLY_TRUCK
        cc.touches.three = 2; // TRUCK
      }
      if (cc.mouseButtons) {
        cc.mouseButtons.left = 1;
        cc.mouseButtons.middle = 4;
        cc.mouseButtons.right = 2;
        cc.mouseButtons.wheel = 8;
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[TwinV2/ck] camera:setup-input-fail', (e as Error).message);
    }
    try {
      cc.boundaryEnclosesCamera = false;
    } catch { /* ignore */ }
    // eslint-disable-next-line no-console
    ck('camera:setup-done');
  }, []);

  return (
    <CameraControls
      ref={controls}
      makeDefault
      enabled={enabled}
    />
  );
}

// ── WEB → OrbitControls fallback (feature-parity essenziale) ───────────
function TwinCameraControlsWeb({ bbox, mode, enabled = true }: Props) {
  const { camera } = useThree();
  const controls = useRef<any>(null);

  const target = useMemo(() => {
    const cx = (bbox.minX + bbox.maxX) / 2;
    const cz = (bbox.minZ + bbox.maxZ) / 2;
    const w = Math.max(bbox.maxX - bbox.minX, 3);
    const d = Math.max(bbox.maxZ - bbox.minZ, 3);
    const maxDim = Math.max(w, d);
    return { cx, cz, maxDim };
  }, [bbox]);

  useEffect(() => {
    if (!camera) return;
    if (mode === 'edit') {
      // Top-down più vicino: 1.1× maxDim (era 1.6×) → casa riempie viewport
      camera.position.set(target.cx, target.maxDim * 1.1, target.cz + 0.01);
    } else if (mode === 'room') {
      // Room ravvicinato: distanza ≈ maxDim * 0.85, altezza confortevole
      const dist = Math.max(target.maxDim * 0.85, 2.6);
      camera.position.set(dist * 0.85, dist * 0.7, dist * 1.0);
    } else {
      // Overview ravvicinato: distanza ≈ maxDim * 0.9 (era 1.5×) → casa
      // occupa ~75-80% viewport a FOV 50°.
      camera.position.set(
        target.cx + target.maxDim * 0.6,
        Math.max(target.maxDim * 0.7, 5),
        target.cz + target.maxDim * 0.85,
      );
    }
    if (controls.current) {
      const targetY = mode === 'room' ? 0.9 : mode === 'overview' ? 0.7 : 0;
      controls.current.target.set(target.cx, targetY, target.cz);
      controls.current.update();
    }
  }, [target, mode, camera]);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enabled={enabled}
      enablePan
      enableZoom
      enableRotate={mode !== 'edit'}
      enableDamping
      dampingFactor={0.05}
      rotateSpeed={1.4}
      zoomSpeed={1.2}
      panSpeed={1.0}
      minDistance={Math.max(1.2, target.maxDim * 0.25)}
      maxDistance={Math.max(20, target.maxDim * 3.5)}
      minPolarAngle={mode === 'edit' ? 0 : Math.PI * 0.08}
      maxPolarAngle={mode === 'edit' ? 0.001 : mode === 'room' ? Math.PI * 0.48 : Math.PI * 0.48}
    />
  );
}
