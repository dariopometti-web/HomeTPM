import React from 'react';
import { View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { spacing, typography } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// -----------------------------------------------------------------------
// EmptyState — premium empty-state block used across Home, Insights,
// Timeline and Room detail. Never fake data — a single warm icon inside
// a soft rounded plate, an emphasized title and a helper line.
//
// Design intent: convey "your story starts today" rather than "you have
// zero data". Optional CTA slot lets callers add an action button below.
// -----------------------------------------------------------------------

type Props = {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  accent?: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
  testID?: string;
};

export default function EmptyState({
  icon = 'leaf-outline', title, body, accent, action, style, compact, testID,
}: Props) {
  const { colors } = useTheme();
  const brand = accent ?? colors.brandPrimary;

  return (
    <View style={[styles.container, compact && styles.compact, style]} testID={testID}>
      <View style={[styles.iconWrap, { backgroundColor: brand + '18', borderColor: brand + '30' }]}>
        <Ionicons name={icon} size={compact ? 24 : 30} color={brand} />
      </View>
      <Text style={[typography.emphasized, { color: colors.onSurface, textAlign: 'center', marginTop: spacing.md }]}>
        {title}
      </Text>
      {body ? (
        <Text style={[typography.bodySoft, { color: colors.onSurfaceSecondary, textAlign: 'center', marginTop: 6, maxWidth: 300 }]}>
          {body}
        </Text>
      ) : null}
      {action ? <View style={{ marginTop: spacing.lg }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  compact: {
    paddingVertical: spacing.lg,
  },
  iconWrap: {
    width: 68, height: 68, borderRadius: 34,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1,
  },
});
