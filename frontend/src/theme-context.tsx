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

  // DEFAULT THEME (Jun 2026) — product decision: HomeTPM defaults to the
  // DARK theme regardless of the OS appearance setting. The user can
  // still override via Settings → Theme to force light or dark. In other
  // words `pref === 'system'` no longer follows the OS; it means "use the
  // product default (dark)". We intentionally keep the `'system'` enum
  // value so legacy stored prefs don't need migration — only its meaning
  // changed. If a future requirement reintroduces OS-follow, replace the
  // `true` on the next line with `system === 'dark'`.
  const dark = pref === 'system' ? true : pref === 'dark';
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
  // DEFAULT THEME (Jun 2026) — fallback outside the provider mirrors the
  // product default (dark). `system` is captured only so the hook rules
  // remain stable; the OS appearance no longer drives the default.
  void system;
  const isDark = true;
  return { colors: isDark ? darkColors : lightColors, dark: isDark };
}
