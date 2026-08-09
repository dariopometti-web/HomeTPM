import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';

import PremiumCard from '@/src/components/premium/PremiumCard';
import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// Dev-only visual QA page.
//
// Displays the newly-generated Kitchen raster asset at the two production
// scales so the design lead can validate the "diorama" quality bar
// BEFORE we generate every other room via nano banana.
// -----------------------------------------------------------------------

const KITCHEN_LARGE = require('@/assets/rooms/kitchen_large.png');
const KITCHEN_MICRO = require('@/assets/rooms/kitchen_micro.png');

export default function IsoPreview() {
  const { colors } = useTheme();
  const sage = '#248A59';

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="iso-preview">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
          <Text style={[typography.eyebrow, { color: sage }]}>House Object System · Raster v1</Text>
          <Text style={[typography.title, { color: colors.onSurface, marginTop: 4 }]}>
            Kitchen — nano banana sample
          </Text>
          <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 6 }]}>
            Same room rendered at production scales. If this passes the bar we replicate the style
            on every other room.
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, gap: spacing.xl }} showsVerticalScrollIndicator={false}>

        {/* LARGE — Room detail hero */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            LARGE · Room detail hero (~4:3)
          </Text>
          <PremiumCard
            elevated="floating"
            bordered
            padded={false}
            style={{ padding: spacing.md, backgroundColor: sage + '10', borderColor: sage + '30', alignItems: 'center' }}
          >
            <Image
              source={KITCHEN_LARGE}
              style={styles.large}
              contentFit="contain"
              transition={200}
            />
          </PremiumCard>
        </View>

        {/* MEDIUM — same asset scaled down, for Home strip */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            MEDIUM · Home strip mini card (uses large asset scaled)
          </Text>
          <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.md, width: 200, alignItems: 'center' }}>
            <Image source={KITCHEN_LARGE} style={styles.medium} contentFit="contain" transition={200} />
            <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]}>Kitchen</Text>
          </PremiumCard>
        </View>

        {/* MICRO — dedicated 1:1 asset */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            MICRO · Digital Twin planogram (1:1 dedicated asset)
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap' }}>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.sm, alignItems: 'center' }}>
              <Image source={KITCHEN_MICRO} style={styles.micro80} contentFit="contain" transition={200} />
              <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4 }]}>Kitchen · 80</Text>
            </PremiumCard>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.sm, alignItems: 'center' }}>
              <Image source={KITCHEN_MICRO} style={styles.micro120} contentFit="contain" transition={200} />
              <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4 }]}>Kitchen · 120</Text>
            </PremiumCard>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.sm, alignItems: 'center' }}>
              <Image source={KITCHEN_MICRO} style={styles.micro160} contentFit="contain" transition={200} />
              <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4 }]}>Kitchen · 160</Text>
            </PremiumCard>
          </View>
        </View>

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  large:    { width: '100%', aspectRatio: 4 / 3, borderRadius: 12 },
  medium:   { width: 160, height: 120 },
  micro80:  { width: 80, height: 80 },
  micro120: { width: 120, height: 120 },
  micro160: { width: 160, height: 160 },
});
