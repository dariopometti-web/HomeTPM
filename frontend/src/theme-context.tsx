import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import { storage } from '@/src/utils/storage';
import { lightColors, darkColors, ThemeColors } from '@/src/theme';

export type ThemePref = 'system' | 'light' | 'dark';
const THEME_KEY = 'homeflow.theme';

type Ctx = {
  colors: ThemeColors;
  dark: boolean;
  pref: ThemePref;
  setPref: (p: ThemePref) => Promise<void>;
  hydrated: boolean;
};

const ThemeCtx = createContext<Ctx | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    (async () => {
      const stored = await storage.getItem<string>(THEME_KEY, '');
      if (stored === 'light' || stored === 'dark' || stored === 'system') setPrefState(stored);
      setHydrated(true);
    })();
  }, []);

  const dark = pref === 'system' ? system === 'dark' : pref === 'dark';
  const colors = dark ? darkColors : lightColors;

  const setPref = useCallback(async (p: ThemePref) => {
    setPrefState(p);
    if (p === 'system') await storage.removeItem(THEME_KEY);
    else await storage.setItem(THEME_KEY, p);
  }, []);

  const value = useMemo(() => ({ colors, dark, pref, setPref, hydrated }), [colors, dark, pref, setPref, hydrated]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export function useThemeCtx(): Ctx {
  const v = useContext(ThemeCtx);
  if (!v) throw new Error('useThemeCtx must be used within ThemeProvider');
  return v;
}

// Backwards-compatible hook used across screens.
export function useTheme(): { colors: ThemeColors; dark: boolean } {
  // Hooks must be called unconditionally, in the same order on every render.
  // We compute BOTH the context and the fallback up-front, then choose which
  // one to return — never conditionally invoking `useColorScheme` further down.
  const v = useContext(ThemeCtx);
  const system = useColorScheme();
  if (v) return { colors: v.colors, dark: v.dark };
  const isDark = system === 'dark';
  return { colors: isDark ? darkColors : lightColors, dark: isDark };
}
