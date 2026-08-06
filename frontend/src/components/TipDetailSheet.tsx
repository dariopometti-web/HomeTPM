import React, { useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, Pressable, Modal, Animated, Easing, Dimensions, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { AiTip } from '@/src/api';

// A slide-up sheet that presents the full tip and gives the user 4 actions:
//   • Ask the AI assistant to expand on the tip
//   • Save (bookmark) the tip
//   • Dismiss the tip (won't be re-suggested for 30 days)
//   • Close
// Kept as a Modal so it works reliably on iOS/Android/Web without pulling in
// a heavy bottom-sheet lib.

type Props = {
  visible: boolean;
  tip: AiTip | null;
  onClose: () => void;
  onDismiss: (tip: AiTip) => Promise<void> | void;
  onToggleSave: (tip: AiTip) => Promise<void> | void;
  savingId?: string | null;
  dismissingId?: string | null;
};

const PRIORITY_COLORS: Record<string, string> = {
  high: '#FF3B30',
  medium: '#FF9500',
  low: '#0A84FF',
};

export default function TipDetailSheet({
  visible, tip, onClose, onDismiss, onToggleSave, savingId, dismissingId,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const translateY = useRef(new Animated.Value(Dimensions.get('window').height)).current;
  const backdrop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(translateY, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(backdrop, { toValue: 1, duration: 220, useNativeDriver: true }),
      ]).start();
    } else {
      translateY.setValue(Dimensions.get('window').height);
      backdrop.setValue(0);
    }
  }, [visible, translateY, backdrop]);

  const prColor = useMemo(() => PRIORITY_COLORS[tip?.priority || 'low'] || colors.brandPrimary, [tip, colors]);
  const isSaved = !!tip?.saved;
  const isBusy = !!(savingId && tip && savingId === tip.tip_id) || !!(dismissingId && tip && dismissingId === tip.tip_id);

  const askAssistant = () => {
    if (!tip) return;
    Haptics.selectionAsync();
    onClose();
    // Small delay lets the sheet slide down cleanly before the tab switch.
    setTimeout(() => router.push('/(tabs)/assistant'), 200);
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)', opacity: backdrop }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <Animated.View
        testID="tip-detail-sheet"
        style={[
          styles.sheet,
          { backgroundColor: colors.surface, transform: [{ translateY }] },
        ]}
      >
        <SafeAreaView edges={['bottom']}>
          <View style={styles.grabber} />
          {tip && (
            <View style={{ padding: spacing.xl, paddingTop: spacing.md }}>
              {/* Header row: category badge + priority pill + close */}
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md }}>
                <View style={[styles.iconLg, { backgroundColor: prColor + '18' }]}>
                  <Ionicons name={(tip.icon as any) || 'sparkles-outline'} size={26} color={prColor} />
                </View>
                <View style={{ flex: 1, marginLeft: spacing.md }}>
                  <Text style={{ color: prColor, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' }}>
                    {t(`advice.category_${tip.category}`, { defaultValue: tip.category })}
                  </Text>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: 2 }}>
                    {t(`advice.priority_${tip.priority}`, { defaultValue: tip.priority })}
                  </Text>
                </View>
                <Pressable testID="tip-close" onPress={onClose} hitSlop={12} style={{ padding: spacing.sm }}>
                  <Ionicons name="close" size={24} color={colors.onSurfaceSecondary} />
                </Pressable>
              </View>

              {/* Title + body */}
              <Text style={{ color: colors.onSurface, fontSize: 22, fontWeight: '800', letterSpacing: -0.4, lineHeight: 28 }}>
                {tip.title}
              </Text>
              <Text style={{ color: colors.onSurfaceSecondary, fontSize: 15, lineHeight: 22, marginTop: spacing.md }}>
                {tip.body}
              </Text>

              {/* Primary CTA */}
              <Pressable
                testID="tip-ask-assistant"
                onPress={askAssistant}
                style={[styles.primaryBtn, { backgroundColor: colors.brandPrimary }]}
              >
                <Ionicons name="sparkles" size={18} color={colors.onBrandPrimary} />
                <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 15, marginLeft: 8 }}>
                  {t('advice.ask_assistant')}
                </Text>
              </Pressable>

              {/* Secondary actions row */}
              <View style={styles.actionsRow}>
                <Pressable
                  testID="tip-toggle-save"
                  disabled={isBusy}
                  onPress={() => { Haptics.selectionAsync(); onToggleSave(tip); }}
                  style={[styles.secondaryBtn, {
                    backgroundColor: isSaved ? colors.brandPrimary + '22' : colors.surfaceSecondary,
                    borderColor: isSaved ? colors.brandPrimary : 'transparent',
                  }]}
                >
                  {isBusy && savingId === tip.tip_id ? (
                    <ActivityIndicator size="small" color={colors.brandPrimary} />
                  ) : (
                    <>
                      <Ionicons
                        name={isSaved ? 'bookmark' : 'bookmark-outline'}
                        size={18}
                        color={isSaved ? colors.brandPrimary : colors.onSurface}
                      />
                      <Text style={{
                        color: isSaved ? colors.brandPrimary : colors.onSurface,
                        fontWeight: '700', fontSize: 13, marginLeft: 6,
                      }}>
                        {isSaved ? t('advice.saved') : t('advice.save')}
                      </Text>
                    </>
                  )}
                </Pressable>

                <Pressable
                  testID="tip-dismiss"
                  disabled={isBusy}
                  onPress={() => { Haptics.selectionAsync(); onDismiss(tip); }}
                  style={[styles.secondaryBtn, { backgroundColor: colors.surfaceSecondary }]}
                >
                  {isBusy && dismissingId === tip.tip_id ? (
                    <ActivityIndicator size="small" color={colors.onSurfaceSecondary} />
                  ) : (
                    <>
                      <Ionicons name="eye-off-outline" size={18} color={colors.onSurface} />
                      <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 13, marginLeft: 6 }}>
                        {t('advice.dismiss')}
                      </Text>
                    </>
                  )}
                </Pressable>
              </View>

              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginTop: spacing.md, textAlign: 'center', lineHeight: 15 }}>
                {t('advice.dismiss_hint')}
              </Text>
            </View>
          )}
        </SafeAreaView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    ...elevation.card,
  },
  grabber: {
    alignSelf: 'center',
    width: 40, height: 4, borderRadius: 2,
    backgroundColor: 'rgba(0,0,0,0.15)',
    marginTop: 8, marginBottom: 4,
  },
  iconLg: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 14, borderRadius: 999,
    marginTop: spacing.xl,
    ...elevation.card,
  },
  actionsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    paddingVertical: 12, borderRadius: radius.md,
    borderWidth: 1.5,
  },
});
