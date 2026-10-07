/**
 * Variante C — Minimal Premium.
 *
 * Very minimal: large wireframe house (edges only), lots of negative
 * space, Health Score as a small superimposed element in the top-right
 * corner of the frame. Reads like a high-end product specification
 * sheet — HomeTPM as an engineered system.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Stack } from 'expo-router';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import IsometricHouse from '@/src/components/prototype/IsometricHouse';
import { PrototypeScroll } from '@/src/components/prototype/PrototypeShell';

export default function HeroVariantC() {
  const { colors } = useTheme();
  const score = 100;

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: 'Hero C — Minimal Premium' }} />
      <PrototypeScroll>
        <View style={styles.wrap}>
          <View style={[styles.card, { backgroundColor: '#07100E', borderColor: 'rgba(62,178,120,0.14)' }]}>
            {/* Top row — date + micro health score chip */}
            <View style={styles.topRow}>
              <View>
                <Text style={[typography.caption, {
                  color: '#8CA399', letterSpacing: 1.6, textTransform: 'uppercase',
                }]}>
                  Lun · 7 ottobre
                </Text>
                <Text style={[typography.eyebrow, { color: colors.brandPrimary, marginTop: 6 }]}>
                  BUONASERA
                </Text>
              </View>
              <MicroScoreChip value={score} brand={colors.brandPrimary} />
            </View>

            {/* Centered house */}
            <View style={styles.houseStage}>
              <IsometricHouse size={240} color={colors.brandPrimary} mode="wireframe"
                fillOpacity={0} strokeOpacity={0.82} />
            </View>

            {/* Bottom spec row */}
            <View style={styles.bottomRow}>
              <Text style={styles.headlineMinimal}>La tua casa splende.</Text>
              <View style={styles.specRow}>
                <View style={styles.spec}>
                  <Text style={styles.specValue}>{score}</Text>
                  <Text style={styles.specLabel}>HEALTH</Text>
                </View>
                <View style={styles.specDivider} />
                <View style={styles.spec}>
                  <Text style={styles.specValue}>3</Text>
                  <Text style={styles.specLabel}>IN ARRIVO</Text>
                </View>
              </View>
            </View>
          </View>
        </View>
      </PrototypeScroll>
    </>
  );
}

function MicroScoreChip({ value, brand }: { value: number; brand: string }) {
  const size = 44;
  const stroke = 2.5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = (value / 100) * c;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: size, height: size }}>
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
      </View>
      <View>
        <Text style={{ color: '#F5F8F6', fontSize: 15, fontWeight: '800', letterSpacing: -0.3, lineHeight: 16 }}>
          {value}
          <Text style={{ color: '#8CA399', fontSize: 11, fontWeight: '600' }}> / 100</Text>
        </Text>
        <Text style={{ color: '#8CA399', fontSize: 10, fontWeight: '600', letterSpacing: 1.2 }}>HEALTH</Text>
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
    padding: spacing.xl,
    minHeight: 380,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  houseStage: {
    marginTop: spacing.md,
    alignItems: 'center', justifyContent: 'center',
    minHeight: 220,
  },
  bottomRow: {
    marginTop: spacing.md,
  },
  headlineMinimal: {
    color: '#F5F8F6', fontSize: 22, fontWeight: '700',
    letterSpacing: -0.4, lineHeight: 28,
  },
  specRow: {
    marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center',
    paddingTop: spacing.md,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)',
  },
  spec: {
    flex: 1,
  },
  specValue: {
    color: '#F5F8F6', fontSize: 20, fontWeight: '800', letterSpacing: -0.4,
  },
  specLabel: {
    color: '#8CA399', fontSize: 10, fontWeight: '600', letterSpacing: 1.4, marginTop: 2,
  },
  specDivider: {
    width: 1, height: 28, backgroundColor: 'rgba(255,255,255,0.06)', marginHorizontal: spacing.lg,
  },
});
