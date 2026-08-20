/**
 * Twin V2 — Production entry (Session 5).
 * Route: /twin
 *
 * Behaviour:
 *   • Feature-flag gate: if OFF → redirect to /.
 *   • If a HomeConfig exists → open the Overview (loads /dev/twin-3d-multiroom).
 *   • If none exists → send the user to the onboarding wizard.
 *
 * We RE-EXPORT the DEV screens (same code, one implementation) instead of
 * duplicating them. The DEV routes are still there but users only enter
 * through /twin (the DEV entry is not exposed anywhere in the UI).
 */
import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, Text, StyleSheet } from 'react-native';
import { Redirect } from 'expo-router';
import { TWIN_V2_ENABLED } from '@/src/twin-feature-flag';
import { loadHomeConfig, type HomeConfig } from '@/src/twin3d/home-config-storage';

export default function TwinEntryProd() {
  const [state, setState] = useState<'checking' | 'no-config' | 'has-config'>('checking');

  useEffect(() => {
    if (!TWIN_V2_ENABLED) return;
    (async () => {
      const cfg: HomeConfig | null = await loadHomeConfig();
      // "No config" also covers the edge case of an empty config
      // (e.g. after account deletion + partial restore) so new users are
      // never stranded on an empty Overview.
      const hasValidConfig = !!(cfg && Array.isArray(cfg.rooms) && cfg.rooms.length > 0);
      setState(hasValidConfig ? 'has-config' : 'no-config');
    })();
  }, []);

  if (!TWIN_V2_ENABLED) return <Redirect href="/" />;
  if (state === 'checking') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#248A59" />
        <Text style={styles.text}>Apro il tuo Digital Twin…</Text>
      </View>
    );
  }
  if (state === 'no-config') return <Redirect href="/twin-onboarding" />;
  return <Redirect href="/twin-overview" />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#F1E9D8' },
  text: { color: '#4A5A50', fontSize: 13, fontWeight: '600' },
});
