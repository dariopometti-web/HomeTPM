import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Animated, ScrollView, NativeSyntheticEvent, NativeScrollEvent, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// Small auto-scrolling carousel that introduces the HomeTPM concept before
// the actual onboarding wizard. Skippable at any time (top-right button).
// Autoplay pauses on user drag and resumes 5s after the last interaction.

const AUTOPLAY_MS = 5000;

type Slide = {
  icon: keyof typeof import('@expo/vector-icons').Ionicons.glyphMap;
  title: string;
  body: string;
  accent: string;
};

type Props = {
  onFinished: () => void;
  onSkipped: () => void;
};

export default function WelcomeCarousel({ onFinished, onSkipped }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const [index, setIndex] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const pauseTimer = useRef<any>(null);

  const slides: Slide[] = useMemo(() => ([
    { icon: 'home',       title: t('welcome.slide1_title'), body: t('welcome.slide1_body'), accent: colors.brandPrimary },
    { icon: 'construct',  title: t('welcome.slide2_title'), body: t('welcome.slide2_body'), accent: '#5AC8FA' },
    { icon: 'sparkles',   title: t('welcome.slide3_title'), body: t('welcome.slide3_body'), accent: '#FF9500' },
    { icon: 'rocket',     title: t('welcome.slide4_title'), body: t('welcome.slide4_body'), accent: '#34C759' },
  ]), [t, colors.brandPrimary]);

  // Autoplay — advance to next slide every AUTOPLAY_MS. Ends by looping back
  // to slide 0 so the user can watch it again while thinking.
  useEffect(() => {
    if (!autoplay) return;
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length;
      scrollRef.current?.scrollTo({ x: next * width, animated: true });
      setIndex(next);
    }, AUTOPLAY_MS);
    return () => clearTimeout(timer);
  }, [autoplay, index, slides.length, width]);

  // Pause autoplay when user drags; resume after 5s of no interaction.
  const pauseAutoplay = () => {
    setAutoplay(false);
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    pauseTimer.current = setTimeout(() => setAutoplay(true), 5000);
  };

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const newIdx = Math.round(e.nativeEvent.contentOffset.x / width);
    if (newIdx !== index) {
      setIndex(newIdx);
      Haptics.selectionAsync();
    }
  };

  const goto = (i: number) => {
    Haptics.selectionAsync();
    pauseAutoplay();
    scrollRef.current?.scrollTo({ x: i * width, animated: true });
    setIndex(i);
  };

  const nextOrFinish = () => {
    if (index === slides.length - 1) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onFinished();
    } else {
      goto(index + 1);
    }
  };

  return (
    <View testID="welcome-carousel" style={{ flex: 1, backgroundColor: colors.surface }}>
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.topBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={[styles.logoDot, { backgroundColor: colors.brandPrimary }]} />
            <Text style={{ color: colors.onSurface, fontSize: 15, fontWeight: '800', marginLeft: 8, letterSpacing: -0.2 }}>
              HomeTPM
            </Text>
          </View>
          <Pressable testID="welcome-skip" onPress={onSkipped} hitSlop={12}>
            <Text style={{ color: colors.onSurfaceSecondary, fontSize: 14, fontWeight: '600' }}>{t('welcome.skip')}</Text>
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onMomentumEnd}
        onScrollBeginDrag={pauseAutoplay}
        style={{ flex: 1 }}
      >
        {slides.map((s, i) => (
          <SlideView key={i} slide={s} active={i === index} colors={colors} width={width} slideHeight={height - 220} />
        ))}
      </ScrollView>

      {/* Progress dots + primary CTA */}
      <SafeAreaView edges={['bottom']}>
        <View style={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.md }}>
          <View style={styles.dotsRow}>
            {slides.map((_, i) => (
              <Pressable key={i} onPress={() => goto(i)} hitSlop={6}>
                <View style={[
                  styles.dot,
                  i === index ? styles.dotActive : null,
                  { backgroundColor: i === index ? colors.brandPrimary : colors.onSurfaceTertiary + '40' },
                ]} />
              </Pressable>
            ))}
          </View>

          <Pressable
            testID="welcome-next"
            onPress={nextOrFinish}
            style={[styles.cta, { backgroundColor: colors.brandPrimary }]}
          >
            <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 16 }}>
              {index === slides.length - 1 ? t('welcome.start_cta') : t('welcome.next_cta')}
            </Text>
            <Ionicons
              name={index === slides.length - 1 ? 'rocket' : 'arrow-forward'}
              size={18}
              color={colors.onBrandPrimary}
              style={{ marginLeft: 8 }}
            />
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

function SlideView({ slide, active, colors, width, slideHeight }: { slide: Slide; active: boolean; colors: any; width: number; slideHeight: number }) {
  const scale = useRef(new Animated.Value(0.92)).current;

  useEffect(() => {
    if (active) {
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 7 }).start();
    } else {
      scale.setValue(0.92);
    }
  }, [active, scale]);

  return (
    <View style={{ width, height: slideHeight, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl }}>
      {/* Big illustration bubble with gradient — the visual anchor */}
      <Animated.View style={{ transform: [{ scale }] }}>
        <LinearGradient
          colors={[slide.accent + 'AA', slide.accent + '22']}
          style={styles.bubble}
        >
          <Ionicons name={slide.icon} size={72} color={slide.accent} />
        </LinearGradient>
      </Animated.View>

      <Text style={[styles.title, { color: colors.onSurface }]}>{slide.title}</Text>
      <Text style={[styles.body, { color: colors.onSurfaceSecondary }]}>{slide.body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  logoDot: { width: 12, height: 12, borderRadius: 6, ...elevation.card },
  bubble: { width: 200, height: 200, borderRadius: 100, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6, marginTop: spacing.xl * 1.2, textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, marginTop: spacing.md, textAlign: 'center', maxWidth: 320 },
  dotsRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', marginBottom: spacing.lg },
  dot: { width: 7, height: 7, borderRadius: 4 },
  dotActive: { width: 22 },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 16, borderRadius: 999, ...elevation.card },
});
