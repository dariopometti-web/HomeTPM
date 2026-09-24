/**
 * Premium Loading Overlay — Block A (Scene Lifecycle & Loading UI).
 *
 * WHAT:
 *   Full-screen native overlay shown while the state machine is in
 *   `idle | loading | warming | ready`. Fades out at `visible`.
 *
 * DESIGN:
 *   • Sfondo: gradient scuro (o chiaro se theme=light) coerente con
 *     scene.background — nessuna transizione hard tra overlay e scena
 *   • Brand mark + progress bar sottile con animazione shimmer
 *   • Testo phase-aware ("Carico gli ambienti…", "Rifinisco luci…")
 *   • NIENTE flash "griglia+muri" perché l'overlay copre finché la scena
 *     non è al phase='visible' (post-warming)
 *
 * WHY (Charter):
 *   Il premium product non deve mai mostrare rendering parziale. Questo
 *   overlay è la "porta" tra "app statica" e "digital twin abitabile".
 */
/* eslint-disable react-native/no-inline-styles */
import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated, Easing } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { SceneProgress } from '../twin-scene-state';

interface Props {
  state: SceneProgress;
  dark?: boolean;
}

const PALETTE_DARK = {
  bg: '#0A0B0D',
  card: '#12161B',
  border: '#232830',
  text: '#F0EDE3',
  subText: '#7A8378',
  accent: '#7AF0AF',
  progressBg: '#1E252D',
};
const PALETTE_LIGHT = {
  bg: '#F5F0E6',
  card: '#FFFFFF',
  border: '#D4CEBE',
  text: '#25332B',
  subText: '#7A8378',
  accent: '#248A59',
  progressBg: '#E8E1D1',
};

export function PremiumLoadingOverlay({ state, dark = true }: Props) {
  const p = dark ? PALETTE_DARK : PALETTE_LIGHT;
  const shouldShow = state.phase !== 'visible' && state.phase !== 'interactive';
  const opacity = useRef(new Animated.Value(shouldShow ? 1 : 0)).current;
  const shimmer = useRef(new Animated.Value(0)).current;

  // Fade in/out based on phase
  useEffect(() => {
    Animated.timing(opacity, {
      toValue: shouldShow ? 1 : 0,
      duration: shouldShow ? 180 : 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [shouldShow, opacity]);

  // Shimmer loop while active
  useEffect(() => {
    if (!shouldShow) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 1, duration: 1400, useNativeDriver: false }),
        Animated.timing(shimmer, { toValue: 0, duration: 0, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shouldShow, shimmer]);

  // Note: we keep the overlay mounted at opacity 0 briefly so the fade-out
  // animation plays. When fully transparent, we don't waste layout time.
  if (!shouldShow && (opacity as any)._value === 0) return null;

  const pct = Math.round(state.progress * 100);
  const primary = state.message || 'Preparo la tua casa…';
  const secondary =
    state.phase === 'loading' ? `Ambienti ${state.detail ?? ''}`.trim() :
    state.phase === 'warming' ? 'Calcolo pareti, luci e materiali' :
    state.phase === 'ready' ? 'Ultimi ritocchi prima dell\'apertura' : '';

  const shimmerX = shimmer.interpolate({ inputRange: [0, 1], outputRange: ['-40%', '140%'] });

  return (
    <Animated.View
      pointerEvents={shouldShow ? 'auto' : 'none'}
      style={[styles.root, { backgroundColor: p.bg, opacity }]}
    >
      <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }]}>
        <View style={[styles.brandRow, { borderColor: p.border }]}>
          <View style={[styles.brandDot, { backgroundColor: p.accent }]}>
            <Ionicons name="home" size={16} color={dark ? '#0A0B0D' : '#FFFFFF'} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.brandTitle, { color: p.text }]}>HomeTPM Digital Twin</Text>
            <Text style={[styles.brandSubtitle, { color: p.subText }]}>Preparazione ambienti 3D</Text>
          </View>
          <Text style={[styles.pct, { color: p.accent }]}>{pct}%</Text>
        </View>

        <View style={[styles.progressBar, { backgroundColor: p.progressBg }]}>
          <View style={[styles.progressFill, { width: `${Math.max(4, pct)}%`, backgroundColor: p.accent }]} />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.shimmer,
              {
                left: shimmerX as any,
                backgroundColor: dark ? 'rgba(122,240,175,0.35)' : 'rgba(36,138,89,0.35)',
              },
            ]}
          />
        </View>

        <Text style={[styles.primary, { color: p.text }]}>{primary}</Text>
        {!!secondary && <Text style={[styles.secondary, { color: p.subText }]}>{secondary}</Text>}

        {state.hasFailures && (
          <View style={styles.warnRow}>
            <Ionicons name="alert-circle" size={12} color="#DC5A3E" />
            <Text style={styles.warnText}>Alcuni ambienti verranno caricati alla prima interazione.</Text>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    // subtle shadow (RN cross-platform)
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 20,
    elevation: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: 16,
  },
  brandDot: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
  brandTitle: { fontSize: 14, fontWeight: '800' },
  brandSubtitle: { fontSize: 11, marginTop: 2 },
  pct: { fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  progressBar: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 14,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  shimmer: {
    position: 'absolute',
    top: 0, bottom: 0,
    width: '40%',
    opacity: 0.55,
  },
  primary: { fontSize: 15, fontWeight: '700', marginBottom: 4 },
  secondary: { fontSize: 12 },
  warnRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12,
    paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#DC5A3E33',
  },
  warnText: { color: '#DC5A3E', fontSize: 11, fontWeight: '600', flex: 1 },
});
