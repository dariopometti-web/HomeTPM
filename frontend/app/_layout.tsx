import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { LogBox } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useIconFonts } from "@/src/hooks/use-icon-fonts";
import { initI18n } from "@/src/i18n";
import { ThemeProvider } from "@/src/theme-context";
import { SubscriptionProvider } from "@/src/subscription-context";

LogBox.ignoreAllLogs(true);
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useIconFonts();
  const [i18nReady, setI18nReady] = useState(false);

  useEffect(() => { initI18n().finally(() => setI18nReady(true)); }, []);

  useEffect(() => {
    if ((loaded || error) && i18nReady) SplashScreen.hideAsync();
  }, [loaded, error, i18nReady]);

  if (!loaded && !error) return null;
  if (!i18nReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <SubscriptionProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="sign-in" options={{ presentation: "card", gestureEnabled: false }} />
            {/* Public web pages (also accessible on native but not linked
                from the app tab bar). App Store Connect references these
                URLs for Support / Privacy / Terms. */}
            <Stack.Screen name="support" />
            <Stack.Screen name="privacy" />
            <Stack.Screen name="terms" />
            <Stack.Screen name="onboarding" options={{ presentation: "card" }} />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="task/[id]" options={{ presentation: "card" }} />
            <Stack.Screen name="new-task" options={{ presentation: "modal" }} />
            <Stack.Screen name="room/[id]" options={{ presentation: "card" }} />
            <Stack.Screen name="appliance/[id]/index" options={{ presentation: "card" }} />
            <Stack.Screen name="appliance/[id]/edit" options={{ presentation: "card" }} />
            <Stack.Screen name="new-appliance" options={{ presentation: "modal" }} />
            <Stack.Screen name="timeline" options={{ presentation: "card" }} />
            <Stack.Screen name="settings" options={{ presentation: "card" }} />
            <Stack.Screen name="health-detail" options={{ presentation: "card" }} />
            <Stack.Screen name="premium" options={{ presentation: "modal" }} />
            <Stack.Screen name="twin-editor" options={{ presentation: "card", gestureEnabled: false }} />
            <Stack.Screen name="twin-poc" options={{ presentation: "card" }} />
            <Stack.Screen name="twin-grid-poc" options={{ presentation: "card" }} />
            <Stack.Screen name="twin-qa" options={{ presentation: "card" }} />
          </Stack>
          </SubscriptionProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
