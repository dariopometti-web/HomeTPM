import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';

import PremiumCard from '@/src/components/premium/PremiumCard';
import { typography, spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// Dev-only visual QA page — shows all 9 room raster assets + Hero ambient
// so the design lead can validate consistency and quality across the
// entire House Object System before we ship it to Home / Twin / Room detail.
// -----------------------------------------------------------------------

const ROOMS = [
  { key: 'kitchen',     name: 'Kitchen' },
  { key: 'living_room', name: 'Living room' },
  { key: 'bedroom',     name: 'Bedroom' },
  { key: 'bathroom',    name: 'Bathroom' },
  { key: 'laundry',     name: 'Laundry' },
  { key: 'garage',      name: 'Garage' },
  { key: 'garden',      name: 'Garden' },
  { key: 'balcony',     name: 'Balcony' },
  { key: 'office',      name: 'Office' },
] as const;

const largeSrc = (k: string) => {
  switch (k) {
    case 'kitchen':     return require('@/assets/rooms/kitchen_large.webp');
    case 'living_room': return require('@/assets/rooms/living_room_large.webp');
    case 'bedroom':     return require('@/assets/rooms/bedroom_large.webp');
    case 'bathroom':    return require('@/assets/rooms/bathroom_large.webp');
    case 'laundry':     return require('@/assets/rooms/laundry_large.webp');
    case 'garage':      return require('@/assets/rooms/garage_large.webp');
    case 'garden':      return require('@/assets/rooms/garden_large.webp');
    case 'balcony':     return require('@/assets/rooms/balcony_large.webp');
    case 'office':      return require('@/assets/rooms/office_large.webp');
    default:            return require('@/assets/rooms/kitchen_large.webp');
  }
};
const microSrc = (k: string) => {
  switch (k) {
    case 'kitchen':     return require('@/assets/rooms/kitchen_micro.webp');
    case 'living_room': return require('@/assets/rooms/living_room_micro.webp');
    case 'bedroom':     return require('@/assets/rooms/bedroom_micro.webp');
    case 'bathroom':    return require('@/assets/rooms/bathroom_micro.webp');
    case 'laundry':     return require('@/assets/rooms/laundry_micro.webp');
    case 'garage':      return require('@/assets/rooms/garage_micro.webp');
    case 'garden':      return require('@/assets/rooms/garden_micro.webp');
    case 'balcony':     return require('@/assets/rooms/balcony_micro.webp');
    case 'office':      return require('@/assets/rooms/office_micro.webp');
    default:            return require('@/assets/rooms/kitchen_micro.webp');
  }
};
const HERO = require('@/assets/rooms/_hero_ambient_large.webp');

export default function IsoPreview() {
  const { colors } = useTheme();
  const sage = '#248A59';

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="iso-preview">
      <SafeAreaView edges={['top']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
          <Text style={[typography.eyebrow, { color: sage }]}>House Object System · v1</Text>
          <Text style={[typography.title, { color: colors.onSurface, marginTop: 4 }]}>
            Full room set + Hero ambient
          </Text>
          <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, marginTop: 6 }]}>
            9 rooms · 2 scales · shared style-lock · total bundle 1.7 MB (WebP).
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, gap: spacing.xl, paddingBottom: 80 }} showsVerticalScrollIndicator={false}>

        {/* HERO AMBIENT */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            HERO · Home ambient background
          </Text>
          <View style={styles.heroWrap}>
            <Image source={HERO} style={styles.heroImg} contentFit="cover" transition={200} />
            {/* Soft overlay to preview readability */}
            <View style={styles.heroOverlayIvory} />
            <View style={styles.heroContent}>
              <Text style={{ color: '#248A59', fontSize: 11, fontWeight: '800', letterSpacing: 1.6 }}>BUONGIORNO</Text>
              <Text style={{ color: '#1F1B18', fontSize: 26, fontWeight: '800', letterSpacing: -0.6, marginTop: 4 }}>
                La tua casa splende.
              </Text>
              <Text style={{ color: '#1F1B18AA', fontSize: 14, marginTop: 8 }}>Tutto è in ordine · 3 attività in arrivo</Text>
            </View>
          </View>
        </View>

        {/* ALL ROOMS — LARGE side by side */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            LARGE · Room detail hero (all rooms)
          </Text>
          <View style={{ gap: spacing.md }}>
            {ROOMS.map(r => (
              <PremiumCard key={r.key} elevated="floating" bordered padded={false} style={styles.roomLargeCard}>
                <Image source={largeSrc(r.key)} style={styles.roomLargeImg} contentFit="contain" transition={200} />
                <Text style={[typography.emphasized, { color: colors.onSurface, marginTop: spacing.sm, textAlign: 'center' }]}>
                  {r.name}
                </Text>
              </PremiumCard>
            ))}
          </View>
        </View>

        {/* MICRO grid — planogram sneak-peek */}
        <View>
          <Text style={[typography.caption, { color: colors.onSurfaceTertiary, marginBottom: spacing.sm }]}>
            MICRO · Twin planogram tiles (1:1 dedicated asset)
          </Text>
          <View style={styles.microGrid}>
            {ROOMS.map(r => (
              <PremiumCard key={r.key} elevated="soft" bordered padded={false} style={styles.microTile}>
                <Image source={microSrc(r.key)} style={styles.microImg} contentFit="contain" transition={200} />
                <Text style={[typography.caption, { color: colors.onSurface, marginTop: 4, textAlign: 'center' }]}>{r.name}</Text>
              </PremiumCard>
            ))}
          </View>
        </View>

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  heroWrap: { height: 220, borderRadius: 24, overflow: 'hidden', position: 'relative' },
  heroImg: { width: '100%', height: '100%' },
  heroOverlayIvory: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    backgroundColor: '#FAF7F2AA',
  },
  heroContent: { position: 'absolute', top: 30, left: 24, right: 24 },

  roomLargeCard: { padding: spacing.md, backgroundColor: '#FAF7F2', alignItems: 'center' },
  roomLargeImg: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12 },

  microGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  microTile: { width: 110, padding: spacing.sm, alignItems: 'center' },
  microImg: { width: 90, height: 90 },
});
