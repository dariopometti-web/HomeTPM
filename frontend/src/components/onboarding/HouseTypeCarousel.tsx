/**
 * HouseTypeCarousel — premium horizontal picker used by the dedicated
 * "Che tipo di casa hai?" onboarding step (Sep 2026).
 *
 * Behaviour:
 *   • Paged horizontal FlatList: one large 16:9 hero per page.
 *   • Snap-to-page (`pagingEnabled`) with subtle horizontal padding so
 *     the neighbouring cards peek through, hinting swipeability.
 *   • Tap on a card ALSO selects it (in addition to snap).
 *   • Selection state is emitted via `onSelect`; the parent owns state.
 *   • Selected card gets an inner glow + a small checkmark badge.
 *   • Pagination dots below track the current page.
 *   • Fully theme-driven — never write raw hex except for shadows.
 *
 * The 8 hero images are the SAME ones already bundled under
 * /assets/heroes/ via the `houseHero()` registry — no new assets, no
 * migration, no duplicate mapping logic.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, Pressable, ImageBackground,
  Dimensions, NativeScrollEvent, NativeSyntheticEvent, ViewToken,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/src/theme-context';
import { spacing, radius, typography } from '@/src/theme';
import {
  HouseType, HOUSE_TYPES, houseHero,
  HOUSE_TYPE_LABEL_IT, HOUSE_TYPE_LABEL_EN,
} from '@/src/assets/houseHeroes';

type Props = {
  value: HouseType | null;
  onSelect: (t: HouseType) => void;
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');
// Horizontal outer padding of the step + a small "peek" so users see the
// next card. Keep the peek modest so the selected card is clearly the
// hero on screen.
const OUTER_H_PADDING = spacing.xl;   // 24px on the sides
const PEEK = 20;                      // 20px of the next card visible
const CARD_WIDTH = SCREEN_WIDTH - (OUTER_H_PADDING * 2) - PEEK;
const CARD_SPACING = spacing.md;      // 16px between cards

export default function HouseTypeCarousel({ value, onSelect }: Props) {
  const { colors, dark } = useTheme();
  const { i18n } = useTranslation();
  const isIT = (i18n.language || 'it').toLowerCase().startsWith('it');
  const listRef = useRef<FlatList<HouseType>>(null);
  const [pageIndex, setPageIndex] = useState<number>(() => {
    const idx = value ? HOUSE_TYPES.indexOf(value) : -1;
    return idx >= 0 ? idx : 0;
  });

  const labels = isIT ? HOUSE_TYPE_LABEL_IT : HOUSE_TYPE_LABEL_EN;

  // Called after snap settles → treat the visible card as "selected".
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find(v => v.isViewable);
    if (!first || typeof first.index !== 'number') return;
    setPageIndex(first.index);
    const t = HOUSE_TYPES[first.index];
    if (t) {
      onSelect(t);
      Haptics.selectionAsync();
    }
  }).current;

  const viewabilityConfig = useMemo(
    () => ({ itemVisiblePercentThreshold: 60 }),
    [],
  );

  // Manual dot tap → animate to page.
  const goToPage = useCallback((idx: number) => {
    Haptics.selectionAsync();
    listRef.current?.scrollToOffset({
      offset: idx * (CARD_WIDTH + CARD_SPACING),
      animated: true,
    });
  }, []);

  const renderItem = useCallback(({ item, index }: { item: HouseType; index: number }) => {
    const isSelected = item === value;
    const hero = houseHero(item);
    return (
      <Pressable
        testID={`house-carousel-card-${item}`}
        onPress={() => {
          Haptics.selectionAsync();
          onSelect(item);
          // Also snap this card to center if the user tapped a neighbour.
          if (index !== pageIndex) {
            listRef.current?.scrollToOffset({
              offset: index * (CARD_WIDTH + CARD_SPACING),
              animated: true,
            });
          }
        }}
        style={({ pressed }) => [
          styles.card,
          {
            width: CARD_WIDTH,
            marginRight: CARD_SPACING,
            borderColor: isSelected ? colors.brandPrimary : 'transparent',
            borderWidth: isSelected ? 2.5 : 0,
            shadowColor: '#000',
            opacity: pressed ? 0.92 : 1,
          },
        ]}
      >
        <ImageBackground
          source={hero || undefined}
          style={styles.heroBg}
          imageStyle={styles.heroImg}
          resizeMode="cover"
        >
          {/* Bottom gradient-like overlay for label legibility */}
          <View
            style={[
              styles.bottomShade,
              { backgroundColor: dark ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.45)' },
            ]}
          />
          {/* Selected badge (top-right) */}
          {isSelected && (
            <View
              testID={`house-carousel-check-${item}`}
              style={[styles.checkBadge, { backgroundColor: colors.brandPrimary }]}
            >
              <Ionicons name="checkmark" size={18} color={colors.onBrandPrimary} />
            </View>
          )}
          {/* Label */}
          <View style={styles.labelWrap}>
            <Text style={[typography.eyebrow, styles.eyebrow]}>
              {isIT ? 'TIPOLOGIA' : 'HOME TYPE'}
            </Text>
            <Text style={styles.heroLabel} numberOfLines={2}>
              {labels[item]}
            </Text>
          </View>
        </ImageBackground>
      </Pressable>
    );
  }, [value, pageIndex, onSelect, labels, isIT, colors.brandPrimary, colors.onBrandPrimary, dark]);

  return (
    <View>
      <FlatList
        ref={listRef}
        testID="house-carousel"
        data={HOUSE_TYPES}
        keyExtractor={(t) => t}
        horizontal
        showsHorizontalScrollIndicator={false}
        renderItem={renderItem}
        // Snap tuned to card width + spacing so pagination lands cleanly.
        snapToInterval={CARD_WIDTH + CARD_SPACING}
        decelerationRate="fast"
        snapToAlignment="start"
        contentContainerStyle={{ paddingLeft: OUTER_H_PADDING, paddingRight: OUTER_H_PADDING }}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={viewabilityConfig}
        initialScrollIndex={pageIndex}
        getItemLayout={(_, i) => ({
          length: CARD_WIDTH + CARD_SPACING,
          offset: (CARD_WIDTH + CARD_SPACING) * i,
          index: i,
        })}
      />

      {/* Pagination dots */}
      <View style={styles.dots} testID="house-carousel-dots">
        {HOUSE_TYPES.map((t, idx) => {
          const active = idx === pageIndex;
          return (
            <Pressable
              key={t}
              onPress={() => goToPage(idx)}
              hitSlop={6}
              style={[
                styles.dot,
                {
                  width: active ? 24 : 8,
                  backgroundColor: active ? colors.brandPrimary : colors.onSurfaceTertiary + '55',
                },
              ]}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    // iOS soft shadow — Android elevation handled by expo default.
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 4,
  },
  heroBg: {
    width: '100%',
    aspectRatio: 16 / 9,
    justifyContent: 'flex-end',
  },
  heroImg: {
    borderRadius: radius.lg,
  },
  bottomShade: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    height: '45%',
  },
  labelWrap: {
    padding: spacing.lg,
    paddingBottom: spacing.lg,
  },
  eyebrow: {
    color: '#FFF',
    letterSpacing: 1.6,
    fontSize: 12,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.35)',
    textShadowRadius: 4,
    marginBottom: 4,
  },
  heroLabel: {
    color: '#FFF',
    fontSize: 24,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowRadius: 6,
  },
  checkBadge: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.md,
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.lg,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
});
