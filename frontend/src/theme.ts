import { useColorScheme } from 'react-native';

export const lightColors = {
  surface: '#FFFFFF',
  onSurface: '#1C1C1E',
  surfaceSecondary: '#F2F2F7',
  onSurfaceSecondary: '#3A3A3C',
  surfaceTertiary: '#E5E5EA',
  onSurfaceTertiary: '#8E8E93',
  surfaceInverse: '#1C1C1E',
  onSurfaceInverse: '#FFFFFF',
  brand: '#248A59',
  brandPrimary: '#248A59',
  onBrandPrimary: '#FFFFFF',
  brandSecondary: '#E9F3ED',
  onBrandSecondary: '#1A6340',
  brandTertiary: '#D3E8DC',
  onBrandTertiary: '#12472E',
  success: '#34C759',
  warning: '#FF9500',
  error: '#FF3B30',
  info: '#8E8E93',
  border: '#E5E5EA',
  borderStrong: '#C7C7CC',
  divider: '#E5E5EA',
};

export const darkColors: typeof lightColors = {
  surface: '#000000',
  onSurface: '#F2F2F7',
  surfaceSecondary: '#1C1C1E',
  onSurfaceSecondary: '#E5E5EA',
  surfaceTertiary: '#2C2C2E',
  onSurfaceTertiary: '#8E8E93',
  surfaceInverse: '#FFFFFF',
  onSurfaceInverse: '#000000',
  brand: '#34C759',
  brandPrimary: '#34C759',
  onBrandPrimary: '#000000',
  brandSecondary: '#1A4D2E',
  onBrandSecondary: '#A3E4B8',
  brandTertiary: '#12331E',
  onBrandTertiary: '#8AE0A4',
  success: '#30D158',
  warning: '#FF9F0A',
  error: '#FF453A',
  info: '#636366',
  border: '#38383A',
  borderStrong: '#48484A',
  divider: '#38383A',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };
export const radius = { sm: 6, md: 12, lg: 20, pill: 999 };

export type ThemeColors = typeof lightColors;

export function useTheme(): { colors: ThemeColors; dark: boolean } {
  // Re-exported here for backwards compatibility. Prefer importing from '@/src/theme-context'.
  const scheme = useColorScheme();
  const dark = scheme === 'dark';
  return { colors: dark ? darkColors : lightColors, dark };
}
