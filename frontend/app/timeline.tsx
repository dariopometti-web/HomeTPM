import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { HomeTPM, TimelineEntry, translateTaskName, translateApplianceCategory, getApplianceDisplayName } from '@/src/api';

export default function Timeline() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const [entries, setEntries] = useState<TimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setEntries(await HomeTPM.timeline({ days_past: 90, days_future: 30, limit: 200 })); }
    catch (e) { console.log(e); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const grouped = groupByDay(entries, t, i18n.language);

  if (loading) {
    return <View style={[styles.center, { backgroundColor: colors.surface }]}><ActivityIndicator color={colors.brandPrimary} /></View>;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="timeline-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('timeline.title')}</Text>
          <View style={{ width: 40 }} />
        </View>
        <Text style={{ color: colors.onSurfaceTertiary, paddingHorizontal: spacing.xl, paddingBottom: spacing.md, fontSize: 13 }}>
          {t('timeline.subtitle')}
        </Text>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.brandPrimary} />}
      >
        {entries.length === 0 && (
          <View style={{ alignItems: 'center', paddingVertical: spacing.xxxl }}>
            <Ionicons name="time-outline" size={40} color={colors.onSurfaceTertiary} />
            <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.md }}>{t('timeline.empty')}</Text>
          </View>
        )}

        {grouped.map(({ label, dayIso, items }) => (
          <View key={dayIso}>
            <Text style={[styles.dayLabel, { color: colors.onSurfaceTertiary }]}>{label}</Text>
            {items.map((e, i) => <TimelineRow key={`${dayIso}-${i}`} entry={e} colors={colors} onPress={() => {
              if (e.type === 'appliance_added' && e.appliance_id) router.push(`/appliance/${e.appliance_id}`);
              else if (e.task_id) router.push(`/task/${e.task_id}`);
            }} />)}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function TimelineRow({ entry, colors, onPress }: { entry: TimelineEntry; colors: any; onPress: () => void }) {
  const { t, i18n } = useTranslation();
  const isCompletion = entry.type === 'completion';
  const isScheduled = entry.type === 'scheduled';
  const isApp = entry.type === 'appliance_added';
  const tone = isCompletion ? colors.brandPrimary : isScheduled ? colors.warning : colors.info;
  const label = isCompletion ? t('timeline.type_completion') : isScheduled ? t('timeline.type_scheduled') : t('timeline.type_appliance_added');
  const time = new Date(entry.date);
  // Localise `appliance_added` rows and any inline appliance mention:
  // prefer `appliance_category_key` (June 2026), fall back to translating the
  // stored `appliance_name` for legacy events.
  const applianceDisplay = (entry.appliance_category_key || entry.appliance_name)
    ? getApplianceDisplayName({
        name: entry.appliance_name || '',
        category_key: entry.appliance_category_key || entry.appliance_name || '',
      } as any)
    : '';
  const applianceLabel = isApp ? (applianceDisplay || translateApplianceCategory(entry.appliance_name || '')) : '';
  return (
    <Pressable onPress={onPress} style={[styles.row, { backgroundColor: colors.surfaceSecondary }]}>
      <View style={[styles.dot, { backgroundColor: tone }]} />
      <View style={[styles.iconWrap, { backgroundColor: tone + '22' }]}>
        <Ionicons name={(entry.task_icon || 'ellipse-outline') as any} size={18} color={tone} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 15 }} numberOfLines={1}>
          {isApp ? applianceLabel : translateTaskName({ name: entry.task_name || '', key: entry.task_key })}
        </Text>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
          {label} · {time.toLocaleTimeString(i18n.language || undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}
          {!isApp && applianceDisplay ? ` · ${applianceDisplay}` : ''}
          {entry.time_spent_min ? ` · ${entry.time_spent_min} min` : ''}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
    </Pressable>
  );
}

function groupByDay(entries: TimelineEntry[], t: (k: string) => string, locale: string) {
  const map = new Map<string, TimelineEntry[]>();
  for (const e of entries) {
    const d = new Date(e.date);
    const key = d.toISOString().slice(0, 10);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(e);
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yest = new Date(today.getTime() - 86400000);
  const tom = new Date(today.getTime() + 86400000);
  const fmtKey = (d: Date) => d.toISOString().slice(0, 10);
  return Array.from(map.entries()).map(([dayIso, items]) => {
    let label: string;
    if (dayIso === fmtKey(today)) label = t('timeline.today');
    else if (dayIso === fmtKey(yest)) label = t('timeline.yesterday');
    else if (dayIso === fmtKey(tom)) label = t('timeline.tomorrow');
    // Use the ACTIVE i18n locale so day names are localised. Falling back to
    // `undefined` uses the JS runtime locale, which on web/TestFlight can be
    // English regardless of the user's in-app language selection.
    else label = new Date(dayIso).toLocaleDateString(locale || undefined, { weekday: 'long', day: 'numeric', month: 'short' });
    return { dayIso, label, items };
  }).sort((a, b) => b.dayIso.localeCompare(a.dayIso));
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { fontSize: 20, fontWeight: '700' },
  dayLabel: { textTransform: 'uppercase', fontSize: 11, letterSpacing: 0.6, marginTop: spacing.lg, marginBottom: spacing.sm, marginLeft: spacing.sm, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  iconWrap: { width: 34, height: 34, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
});
