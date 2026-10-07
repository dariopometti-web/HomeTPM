/**
 * Variante B — Digital Home.
 *
 * The isometric house takes center stage and the Health Score ring
 * wraps around it like a precision instrument reading. Text + context
 * are placed above so hierarchy stays clean. Communicates immediately
 * "HomeTPM is observing your house as a digital system".
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Stack } from 'expo-router';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import IsometricHouse from '@/src/components/prototype/IsometricHouse';
import { PrototypeScroll } from '@/src/components/prototype/PrototypeShell';

export default function HeroVariantB() {
  const { colors } = useTheme();
  const score = 100;

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: 'Hero B — Digital Home' }} />
      <PrototypeScroll>
        <View style={styles.wrap}>
          <View style={[styles.card, { backgroundColor: '#0A1512', borderColor: colors.brandPrimary + '22' }]}>
            {/* Top meta row */}
            <View style={styles.metaRow}>
              <Text style={[typography.caption, {
                color: '#9BB2A3', letterSpacing: 1.4, textTransform: 'uppercase',
              }]}>
                Lun · 7 ottobre
              </Text>
              <View style={styles.statusChip}>
                <View style={[styles.statusDot, { backgroundColor: colors.brandPrimary }]} />
                <Text style={{ color: '#C8D6CE', fontSize: 11, fontWeight: '600', letterSpacing: 0.3 }}>
                  3 attività
                </Text>
              </View>
            </View>

            <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginTop: spacing.sm }]}>
              BUONASERA
            </Text>
            <Text style={styles.headline}>La tua casa splende.</Text>

            {/* House + ring stack */}
            <View style={styles.stageWrap}>
              <View style={styles.ringAbs}>
                <HealthRing value={score} size={240} brand={colors.brandPrimary} />
              </View>
              <View style={styles.houseAbs}>
                <IsometricHouse size={210} color={colors.brandPrimary} mode="glass-glow"
                  fillOpacity={0.10} strokeOpacity={0.80} />
              </View>
              <View style={styles.scoreBadge}>
                <Text style={{ color: '#F5F8F6', fontSize: 42, fontWeight: '800', letterSpacing: -1, lineHeight: 44 }}>
                  {score}
                </Text>
                <Text style={{ color: '#9BB2A3', fontSize: 11, fontWeight: '600', marginTop: 1 }}>/ 100</Text>
              </View>
            </View>
          </View>
        </View>
      </PrototypeScroll>
    </>
  );
}

function HealthRing({ value, size, brand }: { value: number; size: number; brand: string }) {
  const stroke = 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (value / 100) * c;
  // Tick marks around the ring for the "precision instrument" feel.
  const ticks = Array.from({ length: 40 }, (_, i) => i);
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={brand} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
        {/* Tick marks */}
        {ticks.map((i) => {
          const a = (i / ticks.length) * Math.PI * 2 - Math.PI / 2;
          const r1 = r - 4;
          const r2 = r - (i % 5 === 0 ? 10 : 7);
          const x1 = size / 2 + Math.cos(a) * r1;
          const y1 = size / 2 + Math.sin(a) * r1;
          const x2 = size / 2 + Math.cos(a) * r2;
          const y2 = size / 2 + Math.sin(a) * r2;
          return (
            <Circle key={i} cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r={0.6}
              fill="rgba(255,255,255,0.18)" />
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
  },
  card: {
    borderRadius: 28,
    borderWidth: 1,
    overflow: 'hidden',
    padding: spacing.xl,
    paddingBottom: spacing.md,
    minHeight: 340,
  },
  metaRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  statusChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
  },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  headline: {
    color: '#F5F8F6', fontSize: 24, fontWeight: '800',
    letterSpacing: -0.6, lineHeight: 30, marginTop: 4,
  },
  stageWrap: {
    height: 240, marginTop: spacing.md,
    alignItems: 'center', justifyContent: 'center',
    position: 'relative',
  },
  ringAbs: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  houseAbs: { position: 'absolute' },
  scoreBadge: {
    position: 'absolute', bottom: -4, right: 0,
    alignItems: 'center',
  },
});
