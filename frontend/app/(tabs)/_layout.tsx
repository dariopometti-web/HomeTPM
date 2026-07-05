import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/src/theme';

export default function TabsLayout() {
  const { colors } = useTheme();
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
      <Tabs.Screen
        name="home"
        options={{ title: 'Home', tabBarIcon: ({ color, size }) => <Ionicons name="home" size={size} color={color} />, tabBarButtonTestID: 'tab-home' }}
      />
      <Tabs.Screen
        name="tasks"
        options={{ title: 'Tasks', tabBarIcon: ({ color, size }) => <Ionicons name="list" size={size} color={color} />, tabBarButtonTestID: 'tab-tasks' }}
      />
      <Tabs.Screen
        name="rooms"
        options={{ title: 'Rooms', tabBarIcon: ({ color, size }) => <Ionicons name="grid" size={size} color={color} />, tabBarButtonTestID: 'tab-rooms' }}
      />
      <Tabs.Screen
        name="insights"
        options={{ title: 'Insights', tabBarIcon: ({ color, size }) => <Ionicons name="stats-chart" size={size} color={color} />, tabBarButtonTestID: 'tab-insights' }}
      />
    </Tabs>
  );
}
