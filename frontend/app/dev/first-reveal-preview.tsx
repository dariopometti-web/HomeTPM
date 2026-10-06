/**
 * /dev/first-reveal-preview — isolated web preview of the First Reveal.
 *
 * This route is NOT shipped in production menus. It exists so the
 * HomeIntelligencePresence cinematic (First Reveal mode) can be
 * previewed on the web / in a browser WITHOUT going through the
 * iOS-only Sign in with Apple flow. It mounts the real Presence
 * component with a canned `firstRevealFacts` array so we can
 * screenshot and timing-verify the birth sequence.
 *
 * All assets used here are the production Presence + nucleus — no
 * forked copies. If the real screen regresses, this preview will
 * regress identically.
 */
import React, { useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import HomeIntelligencePresence, {
  type SignalItem,
} from '@/src/components/HomeIntelligencePresence';
import { useTheme } from '@/src/theme-context';
import { typography, spacing, radius } from '@/src/theme';

export default function FirstRevealPreview() {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  const [activationId, setActivationId] = useState(1);

  // Representative facts matching a real onboarding payload.
  const facts: { key: string; label: string }[] = [
    { key: 'rooms', label: '4 ambienti' },
    { key: 'people', label: '2 persone' },
    { key: 'pets', label: '1 animale' },
    { key: 'pace', label: 'Ritmo moderato' },
    { key: 'profile', label: 'Pulizia bilanciata' },
  ];

  const signals: SignalItem[] = [
    { label: 'Nessun alert' },
    { label: '3 in arrivo' },
    { label: '4 ambienti' },
    { label: 'Casa' },
    { label: 'Osservazione' },
  ];

  const relaunch = useCallback(() => {
    setVisible(false);
    setTimeout(() => {
      setActivationId((n) => n + 1);
      setVisible(true);
    }, 300);
  }, []);

  const launch = useCallback(() => {
    setActivationId((n) => n + 1);
    setVisible(true);
  }, []);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.surface }]}>
      <View style={styles.header}>
        <Text style={[typography.title, { color: colors.onSurface }]}>Dev · First Reveal Preview</Text>
        <Text style={[typography.caption, { color: colors.onSurfaceSecondary, marginTop: 4 }]}>
          Birth → 4 narrative beats → facts → finale
        </Text>
        <Pressable
          onPress={visible ? relaunch : launch}
          style={({ pressed }) => [
            styles.cta,
            { backgroundColor: colors.brandPrimary, opacity: pressed ? 0.85 : 1 },
          ]}
          testID="first-reveal-preview-replay"
        >
          <Text style={[typography.button, { color: colors.onBrandPrimary }]}>
            {visible ? 'Replay' : 'Launch First Reveal'}
          </Text>
        </Pressable>
      </View>

      {visible && (
        <HomeIntelligencePresence
          key={`fr-preview-${activationId}`}
          visible
          origin={{ x: 195, y: 420, size: 44 }}
          onDismiss={() => setVisible(false)}
          activationId={activationId}
          signals={signals}
          daily={null}
          insights={[]}
          primary={null}
          loading={false}
          firstRevealFacts={facts}
          onFirstRevealCta={() => {
            // In the real app this transitions into the normal flow.
            // For the preview we just close so the user can replay.
            setVisible(false);
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  cta: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    alignSelf: 'flex-start',
  },
});
