/**
 * Prototype shell — recreates the Home visual context (header +
 * placeholder for Home Intelligence hero below) WITHOUT touching
 * `app/(tabs)/home.tsx` or any real data. Used to render the three
 * static Hero redesign variants side-by-side with the surrounding UI
 * so hierarchy and proportions can be judged honestly.
 *
 * This file is intentionally decoupled from the real Home runtime:
 *   - no router/useFocusEffect
 *   - no backend fetch
 *   - no HomeIntelligencePresence (frozen)
 *   - no First Reveal lifecycle (frozen)
 *   - no persistence (frozen)
 */
import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

export function HeaderBar({ title = 'HomeTPM' }: { title?: string }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
      <View style={headerStyles.row}>
        <Text style={[typography.title, { color: colors.onSurface, fontSize: 22 }]}>
          {title}
        </Text>
        <View style={headerStyles.spacer} />
        <View style={[headerStyles.chip, { borderColor: colors.border }]}>
          <Text style={[typography.caption, { color: colors.onSurfaceSecondary }]}>Casa 1</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

/** Minimal, non-animated placeholder of the Home Intelligence card so
 *  the hierarchy with the new Hero can be evaluated. Not the real HI
 *  component — this prototype must never touch the frozen file. */
export function HomeIntelligencePlaceholder() {
  const { colors } = useTheme();
  return (
    <View
      style={[hiStyles.card, {
        backgroundColor: colors.surfaceSecondary,
        borderColor: colors.border,
      }]}
      testID="hi-placeholder"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <Svg width={44} height={44}>
          <Circle cx={22} cy={22} r={10} fill={colors.brandPrimary} opacity={0.25} />
          <Circle cx={22} cy={22} r={6} fill={colors.brandPrimary} />
        </Svg>
        <View style={{ flex: 1 }}>
          <Text
            style={[typography.caption, {
              color: colors.onSurfaceTertiary,
              letterSpacing: 1,
              textTransform: 'uppercase',
            }]}
          >
            HOME INTELLIGENCE
          </Text>
          <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: 2 }]}>
            Tutto sotto controllo
          </Text>
          <Text style={[typography.body, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
            3 attività in arrivo questa settimana.
          </Text>
        </View>
      </View>
    </View>
  );
}

export function PrototypeScroll({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <HeaderBar />
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxxl }}
        showsVerticalScrollIndicator={false}
      >
        {children}
        <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.lg }}>
          <HomeIntelligencePlaceholder />
        </View>
      </ScrollView>
    </View>
  );
}

const headerStyles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing.xl, paddingVertical: spacing.sm,
  },
  spacer: { flex: 1 },
  chip: {
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 999, borderWidth: 1,
  },
});

const hiStyles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: spacing.lg,
  },
});
