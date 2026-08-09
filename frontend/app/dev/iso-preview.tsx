import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import IsoScene from '@/src/components/illustrations/IsoScene';
import PremiumCard from '@/src/components/premium/PremiumCard';
import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// Dev-only visual QA page.
//
// Renders the flagship IsoScene (Kitchen) at all three detail levels so
// the design lead can validate the "diorama" quality bar before we roll
// the same treatment out to the remaining eight rooms.
//
// Navigate here manually with `expo://…/dev/iso-preview` on device or
// `/dev/iso-preview` on the web preview.
// -----------------------------------------------------------------------

export default function IsoPreview() {
  const { colors } = useTheme();
  const sage = '#248A59';

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="iso-preview">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
          <Text style={[typography.eyebrow, { color: sage }]}>House Object System</Text>
          <Text style={[typography.title, { color: colors.onSurface, marginTop: 4 }]}>
            Kitchen — quality bar
          </Text>
          <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 6 }]}>
            Same scene rendered at three scales. Approve to roll out to all rooms.
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, gap: spacing.xl }} showsVerticalScrollIndicator={false}>
        {/* LARGE — Room detail hero */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            LARGE · Room detail hero
          </Text>
          <PremiumCard elevated="floating" bordered padded={false} style={{ padding: spacing.md, alignItems: 'center', backgroundColor: sage + '10', borderColor: sage + '30' }}>
            <IsoScene kind="kitchen" color={sage} size={320} detail="large" />
          </PremiumCard>
        </View>

        {/* MEDIUM — Home strip mini */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            MEDIUM · Home strip mini card
          </Text>
          <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.md, width: 156, alignItems: 'center' }}>
            <IsoScene kind="kitchen" color={sage} size={140} detail="medium" />
            <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm }]}>Kitchen</Text>
          </PremiumCard>
        </View>

        {/* MICRO — Twin planogram tile */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            MICRO · Digital Twin planogram tile
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' }}>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.sm, alignItems: 'center' }}>
              <IsoScene kind="kitchen" color={sage} size={80} detail="micro" />
              <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4 }]}>Kitchen</Text>
            </PremiumCard>
            <PremiumCard elevated="soft" bordered padded={false} style={{ padding: spacing.sm, alignItems: 'center' }}>
              <IsoScene kind="kitchen" color={sage} size={100} detail="micro" />
              <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4 }]}>Kitchen (100)</Text>
            </PremiumCard>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({});
