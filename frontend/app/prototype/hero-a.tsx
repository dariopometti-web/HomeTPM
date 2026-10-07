/**
 * Variante A — Conservative.
 *
 * Preserve the current hero composition (text left, Health Score right)
 * and replace the photographic background with a dark surface + a very
 * discreet isometric house motif tucked into the right side as subtle
 * context. The hero reads 95% like the current one — this is an
 * evolution, not a rewrite.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Stack } from 'expo-router';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import IsometricHouse from '@/src/components/prototype/IsometricHouse';
import { PrototypeScroll } from '@/src/components/prototype/PrototypeShell';

export default function HeroVariantA() {
  const { colors } = useTheme();
  const score = 100;

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: 'Hero A — Conservative' }} />
      <PrototypeScroll>
        <View style={styles.wrap}>
          <View style={[styles.card, { backgroundColor: '#0A1512', borderColor: colors.brandPrimary + '22' }]}>
            {/* House motif — discreet, right side, low opacity */}
            <View style={styles.motifWrap} pointerEvents="none">
              <View style={{ opacity: 0.45 }}>
                <IsometricHouse size={200} color={colors.brandPrimary} mode="glass" fillOpacity={0.07} strokeOpacity={0.55} />
              </View>
            </View>

            <View style={styles.content}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.caption, {
                  color: '#9BB2A3', letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 4,
                }]}>
                  Lun · 7 ottobre
                </Text>
                <Text style={[typography.eyebrow, { color: colors.brandPrimary }]}>
                  BUONASERA
                </Text>
                <Text style={styles.headline}>La tua casa splende.</Text>
                <View style={styles.statusRow}>
                  <View style={[styles.statusDot, { backgroundColor: colors.brandPrimary }]} />
                  <Text style={[typography.body, { color: '#C8D6CE' }]}>
                    3 attività in arrivo
                  </Text>
                </View>
              </View>

              <View style={styles.ringWrap}>
                <HealthRing value={score} brand={colors.brandPrimary} />
              </View>
            </View>
          </View>
        </View>
      </PrototypeScroll>
    </>
  );
}

function HealthRing({ value, brand }: { value: number; brand: string }) {
  const size = 92;
  const stroke = 3.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (value / 100) * c;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={brand} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          fill="none"
        />
      </Svg>
      <View style={{ position: 'absolute', alignItems: 'center' }}>
        <Text style={{ color: '#F5F8F6', fontSize: 26, fontWeight: '800', letterSpacing: -0.5 }}>{value}</Text>
        <Text style={{ color: '#9BB2A3', fontSize: 11, fontWeight: '600', marginTop: -2 }}>/ 100</Text>
      </View>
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
    minHeight: 200,
    position: 'relative',
  },
  motifWrap: {
    position: 'absolute',
    right: -24, top: 2,
    width: 220, height: 200,
    alignItems: 'center', justifyContent: 'center',
  },
  content: {
    flexDirection: 'row', alignItems: 'center',
    padding: spacing.xl, minHeight: 200,
  },
  headline: {
    color: '#F5F8F6', fontSize: 24, fontWeight: '800',
    letterSpacing: -0.6, lineHeight: 30, marginTop: 6,
  },
  statusRow: {
    marginTop: spacing.md, flexDirection: 'row',
    alignItems: 'center', gap: 8,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  ringWrap: {
    width: 108, height: 108,
    alignItems: 'center', justifyContent: 'center',
    marginLeft: spacing.md,
  },
});
