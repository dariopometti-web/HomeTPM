import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Redirect } from 'expo-router';

import { HomeFlow } from '@/src/api';
import { storage } from '@/src/utils/storage';
import { useTheme } from '@/src/theme-context';

// Client-side gate: decides whether to send the user to onboarding or to the tabs.
// We prefer AsyncStorage as source of truth (per PRD: "solo client"), but we still
// call the backend `preferences` endpoint so a server reset (e.g., seed wipe) also
// re-triggers the wizard. Whichever says "not done" wins.
const ONBOARDING_KEY = 'homeflow.onboarding.completed.v1';

export default function Index() {
  const { colors } = useTheme();
  const [status, setStatus] = useState<'loading' | 'onboard' | 'home'>('loading');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let local: string | null = null;
      try { local = await storage.getItem<string>(ONBOARDING_KEY, ''); } catch {}
      // If the user already finished on this device, jump straight to home.
      if (local === 'true') {
        if (!cancelled) setStatus('home');
        return;
      }
      // Otherwise, defer to the backend so a fresh install after a demo reset also
      // re-shows the wizard.
      try {
        const prefs = await HomeFlow.preferences();
        if (cancelled) return;
        if (prefs?.onboarding_completed) {
          try { await storage.setItem(ONBOARDING_KEY, 'true'); } catch {}
          setStatus('home');
        } else {
          setStatus('onboard');
        }
      } catch {
        if (!cancelled) setStatus('home'); // fail-open: never block the user
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.brandPrimary} />
      </View>
    );
  }
  return <Redirect href={status === 'onboard' ? '/onboarding' : '/(tabs)/home'} />;
}
