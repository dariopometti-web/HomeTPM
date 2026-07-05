import { useColorScheme } from 'react-native';

// HomeFlow design tokens — "warm minimal" premium palette.
// Inspired by Apple Home, Notion and Home Assistant: warm off-white surface,
// pure white cards floated with a very soft shadow, sage-green brand, and
// per-category accent colours so glanceable content stays glanceable.

export const lightColors = {
  // Ambient background of the app (warm, not pure white).
  surface: '#FAF7F2',
  onSurface: '#1A1F1B',
  // Cards float on top of `surface` and are pure white.
  surfaceSecondary: '#FFFFFF',
  onSurfaceSecondary: '#3A3F3A',
  surfaceTertiary: '#F1EDE6',
  onSurfaceTertiary: '#7A7D77',
  surfaceInverse: '#1A1F1B',
  onSurfaceInverse: '#FFFFFF',
  // Sage green stays the primary brand.
  brand: '#248A59',
  brandPrimary: '#248A59',
  onBrandPrimary: '#FFFFFF',
  brandSecondary: '#E4F1EA',
  onBrandSecondary: '#1A6340',
  brandTertiary: '#CFE5D8',
  onBrandTertiary: '#12472E',
  // Signal colours (a little warmer than iOS defaults to fit the palette).
  success: '#2FA764',
  warning: '#E19634',
  error: '#D8452F',
  info: '#7A7D77',
  border: '#EAE5DC',
  borderStrong: '#D6D0C4',
  divider: '#EAE5DC',
};

export const darkColors: typeof lightColors = {
  surface: '#0E1310',
  onSurface: '#F0F3F0',
  surfaceSecondary: '#171C18',
  onSurfaceSecondary: '#D6D9D5',
  surfaceTertiary: '#1E2420',
  onSurfaceTertiary: '#8A8E88',
  surfaceInverse: '#F0F3F0',
  onSurfaceInverse: '#0E1310',
  brand: '#3EB278',
  brandPrimary: '#3EB278',
  onBrandPrimary: '#0E1310',
  brandSecondary: '#1B3826',
  onBrandSecondary: '#A5E4BE',
  brandTertiary: '#0F2416',
  onBrandTertiary: '#8AD9A6',
  success: '#3EB278',
  warning: '#F0A650',
  error: '#F26454',
  info: '#8A8E88',
  border: '#242A26',
  borderStrong: '#333A34',
  divider: '#242A26',
};

// Category-specific accents (used for chips, task rows, health breakdown).
export const categoryColors = {
  cleaning: { light: '#248A59', dark: '#3EB278', bg: '#E4F1EA' },
  maintenance: { light: '#C97828', dark: '#E19634', bg: '#F7E9D5' },
  pet: { light: '#7C5CD6', dark: '#9E86E8', bg: '#EEE7FA' },
  appliance: { light: '#3B7ED1', dark: '#5B9BE8', bg: '#E1EDFA' },
} as const;

// Room accent palette — a soft rotating palette so each room card feels alive
// but the overall page never gets visually noisy.
export const roomAccents: { key: string; light: string; bg: string; dark: string; darkBg: string }[] = [
  { key: 'kitchen',     light: '#C97828', bg: '#F7E9D5', dark: '#E19634', darkBg: '#3A2E1A' },   // warm amber
  { key: 'bathroom',    light: '#4C86BE', bg: '#E1EDFA', dark: '#6BA0D2', darkBg: '#1A2A3A' },   // dusty blue
  { key: 'bedroom',     light: '#7C5CD6', bg: '#EEE7FA', dark: '#9E86E8', darkBg: '#2A203E' },   // soft lavender
  { key: 'living_room', light: '#248A59', bg: '#E4F1EA', dark: '#3EB278', darkBg: '#1B3826' },   // sage green
  { key: 'laundry',     light: '#5F9EA0', bg: '#E1EFEF', dark: '#7EB8B9', darkBg: '#1A2E30' },   // teal
  { key: 'garage',      light: '#6E6E75', bg: '#EAEAEC', dark: '#8A8A92', darkBg: '#25252A' },   // stone gray
  { key: 'garden',      light: '#5FA855', bg: '#E4F1DE', dark: '#78C56C', darkBg: '#1E3020' },   // grass green
  { key: 'balcony',     light: '#D3714E', bg: '#F9E4D9', dark: '#E58C68', darkBg: '#3A241C' },   // sunset terracotta
];

export function accentForRoom(key: string | null | undefined, dark: boolean = false) {
  const found = roomAccents.find(r => r.key === key);
  if (!found) return dark ? { fg: '#8A8E88', bg: '#25252A' } : { fg: '#6E6E75', bg: '#EAEAEC' };
  return dark ? { fg: found.dark, bg: found.darkBg } : { fg: found.light, bg: found.bg };
}

// Elevation — very subtle shadow, always green-tinted so it feels warm.
export const elevation = {
  card: {
    shadowColor: '#14281A',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  cardStrong: {
    shadowColor: '#14281A',
    shadowOpacity: 0.10,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
};

// Spacing scale — a hair more airy than before.
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 36, xxxl: 56 };
// Softer radii for the "Home Assistant / Apple" look.
export const radius = { sm: 8, md: 16, lg: 22, pill: 999 };

export type ThemeColors = typeof lightColors;

export function useTheme(): { colors: ThemeColors; dark: boolean } {
  // Re-exported here for backwards compatibility. Prefer importing from '@/src/theme-context'.
  const scheme = useColorScheme();
  const dark = scheme === 'dark';
  return { colors: dark ? darkColors : lightColors, dark };
}
