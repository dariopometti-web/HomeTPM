import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/src/theme-context';

export default function TabsLayout() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brandPrimary,
        tabBarInactiveTintColor: colors.onSurfaceTertiary,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 0.5,
          height: 84,
          paddingTop: 8,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="home" options={{ title: t('tabs.home'), tabBarIcon: ({ color, size }) => <Ionicons name="home" size={size} color={color} />, tabBarButtonTestID: 'tab-home' }} />
      <Tabs.Screen name="tasks" options={{ title: t('tabs.tasks'), tabBarIcon: ({ color, size }) => <Ionicons name="list" size={size} color={color} />, tabBarButtonTestID: 'tab-tasks' }} />
      <Tabs.Screen name="my-home" options={{ title: t('tabs.my_home'), tabBarIcon: ({ color, size }) => <Ionicons name="grid" size={size} color={color} />, tabBarButtonTestID: 'tab-myhome' }} />
      <Tabs.Screen name="insights" options={{ title: t('tabs.insights'), tabBarIcon: ({ color, size }) => <Ionicons name="stats-chart" size={size} color={color} />, tabBarButtonTestID: 'tab-insights' }} />
      <Tabs.Screen name="assistant" options={{ title: t('tabs.assistant'), tabBarIcon: ({ color, size }) => <Ionicons name="sparkles" size={size} color={color} />, tabBarButtonTestID: 'tab-assistant' }} />
    </Tabs>
  );
}
