import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ImageBackground, StyleProp, ViewStyle } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { HomeTPM } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';
import {
  HouseType, houseHero, normaliseHouseType,
} from '@/src/assets/houseHeroes';

type Props = {
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
};

/**
 * "La tua casa" Hero — a static, decorative image tied to the user's
 * chosen house type (monolocale, villa, etc.). No relation to the real
 * floor plan or configured rooms.
 *
 * If the user hasn't chosen a type yet, we show a neutral prompt that
 * links to Settings → "La tua casa".
 */
export default function HouseTypeHero({ style, onPress }: Props) {
  const { colors, dark } = useTheme();
  const { i18n, t } = useTranslation();
  const router = useRouter();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const [houseType, setHouseType] = useState<HouseType | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const raw = await HomeTPM.houseType();
      setHouseType(normaliseHouseType(raw));
    } catch {
      setHouseType(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const hero = houseHero(houseType);

  const handlePress = () => {
    Haptics.selectionAsync();
    if (onPress) onPress();
    else router.push('/settings/house-type');
  };

  // Not set → prompt with plain surface, no image, just a call-to-action.
  if (!houseType || !hero) {
    return (
      <Pressable
        onPress={handlePress}
        testID="house-type-hero-empty"
        style={({ pressed }) => [
          styles.empty,
          {
            backgroundColor: colors.surfaceSecondary,
            borderColor: colors.border,
            opacity: pressed ? 0.85 : loading ? 0.6 : 1,
          },
          style,
        ]}
      >
        <View style={[styles.emptyIcon, { backgroundColor: colors.brandPrimary + '22' }]}>
          <Ionicons name="home-outline" size={26} color={colors.brandPrimary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[typography.eyebrow, { color: colors.brandPrimary, letterSpacing: 1.4 }]}>
            {t('house_type.eyebrow', { defaultValue: 'LA TUA CASA' })}
          </Text>
          <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: '700', marginTop: 2 }}>
            {t('house_type.empty_title', { defaultValue: isIT ? 'Scegli la tipologia' : 'Choose your home type' })}
          </Text>
          <Text style={{ color: colors.onSurfaceTertiary, fontSize: 13, marginTop: 2 }}>
            {t('house_type.empty_body', { defaultValue: isIT
              ? 'Personalizza l\'aspetto della tua Home in un secondo.'
              : 'Personalise the look of your Home in a second.'
            })}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.onSurfaceTertiary} />
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={handlePress}
      testID="house-type-hero"
      style={({ pressed }) => [
        styles.hero,
        { backgroundColor: colors.surfaceSecondary, opacity: pressed ? 0.9 : 1 },
        style,
      ]}
    >
      <ImageBackground
        source={hero}
        style={styles.heroBg}
        imageStyle={styles.heroImg}
        resizeMode="cover"
      >
        <View style={[styles.heroOverlay, { backgroundColor: dark ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.15)' }]} />
        <View style={styles.heroContent}>
          {/* Sep 2026 pivot: only "LA TUA CASA" is shown here. The specific
              type label (Trilocale/Villa/etc.) has been intentionally
              removed from the Home hero — the hero image itself already
              conveys the type. */}
          <Text style={[typography.eyebrow, styles.heroEyebrow]}>
            {t('house_type.eyebrow', { defaultValue: 'LA TUA CASA' })}
          </Text>
        </View>
      </ImageBackground>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  empty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyIcon: {
    width: 46, height: 46, borderRadius: 23,
    alignItems: 'center', justifyContent: 'center',
  },
  hero: {
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  heroBg: {
    width: '100%',
    aspectRatio: 16 / 9,
    justifyContent: 'flex-end',
  },
  heroImg: {
    borderRadius: radius.lg,
  },
  heroOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  heroContent: {
    padding: spacing.lg,
    // Sep 2026: since only the eyebrow lives here now, add a bit more
    // vertical breathing room so "LA TUA CASA" doesn't sit flush with the
    // bottom edge of the hero. The image aspect stays 16:9.
    paddingBottom: spacing.lg + 4,
  },
  heroEyebrow: {
    color: '#FFF',
    letterSpacing: 1.6,
    fontSize: 13,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 6,
  },
});
