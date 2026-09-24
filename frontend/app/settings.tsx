import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator, Switch, Linking, Modal, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import { useTranslation } from 'react-i18next';

import { spacing, radius } from '@/src/theme';
import { useTheme, useThemeCtx, ThemePref } from '@/src/theme-context';
import { setLanguage, getStoredLangPreference, COMPLETE_LANGS, SupportedLang } from '@/src/i18n';

// Native names of the supported languages — always shown in the language's own tongue
// so foreign users can spot their language even if the app is currently in another one.
const NATIVE_LANG_NAMES: Record<SupportedLang, string> = {
  en: 'English',
  it: 'Italiano',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  pt: 'Português',
};
function nativeLangName(l: SupportedLang): string {
  return NATIVE_LANG_NAMES[l] || l;
}
import { HomeTPM, HouseProfile, DailyPace, RobotType, Preferences, normalizeHouseProfile } from '@/src/api';
import { useSubscription } from '@/src/subscription-context';
import { storage } from '@/src/utils/storage';
import { confirm } from '@/src/utils/confirm';
import {
  areNotificationsEnabled,
  setNotificationsEnabled,
  ensurePermissions,
  cancelAllHomeTPMNotifications,
  syncSchedule,
} from '@/src/notifications';

export default function SettingsScreen() {
  const { colors } = useTheme();
  const { pref, setPref } = useThemeCtx();
  const { t, i18n } = useTranslation();
  const router = useRouter();

  const [langPref, setLangPref] = useState<'system' | SupportedLang>('system');
  const [busyReset, setBusyReset] = useState(false);
  const [notifOn, setNotifOn] = useState<boolean>(true);
  const [notifPermGranted, setNotifPermGranted] = useState<boolean>(false);
  const [notifBusy, setNotifBusy] = useState<boolean>(false);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [busyProfile, setBusyProfile] = useState(false);
  const [busyRegenerate, setBusyRegenerate] = useState(false);
  const { isPremium, devToggle } = useSubscription();
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Location picker modal
  const [locOpen, setLocOpen] = useState(false);
  const [locQuery, setLocQuery] = useState('');
  const [locResults, setLocResults] = useState<any[]>([]);
  const [locSearching, setLocSearching] = useState(false);

  useEffect(() => {
    if (!locOpen) return;
    const q = locQuery.trim();
    if (q.length < 2) { setLocResults([]); return; }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLocSearching(true);
      try {
        const results = await HomeTPM.weatherSearch(q, i18n.language);
        if (!cancelled) setLocResults(results);
      } catch { if (!cancelled) setLocResults([]); }
      finally { if (!cancelled) setLocSearching(false); }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [locQuery, locOpen, i18n.language]);

  const pickLocation = async (r: any) => {
    Haptics.selectionAsync();
    const label = [r.name, r.admin1, r.country].filter(Boolean).join(', ');
    const location = { lat: r.lat, lon: r.lon, label, country_code: r.country_code };
    try {
      const updated = await HomeTPM.updatePreferences({ location });
      setPrefs(updated);
      setLocOpen(false); setLocQuery(''); setLocResults([]);
    } catch { Alert.alert(t('common.retry')); }
  };

  useEffect(() => {
    getStoredLangPreference().then(setLangPref);
    (async () => {
      setNotifOn(await areNotificationsEnabled());
      const perm = await ensurePermissions(false);
      setNotifPermGranted(perm.granted);
      try { setPrefs(await HomeTPM.preferences()); } catch {}
    })();
  }, []);

  const onPickProfile = async (p: HouseProfile) => {
    if (!prefs || busyProfile || prefs.house_profile === p) return;
    Haptics.selectionAsync();
    setBusyProfile(true);
    try {
      const res = await HomeTPM.rescaleRecurrence(p);
      setPrefs({ ...prefs, house_profile: p });
      if (res.changed > 0) {
        // Small toast-like feedback (Alert is fine here — user is on a settings page).
        Alert.alert(t('settings.rescale_success', { n: res.changed }));
      }
    } catch {
      Alert.alert(t('common.retry'));
    } finally { setBusyProfile(false); }
  };

  const onPickPace = async (p: DailyPace) => {
    if (!prefs || prefs.daily_pace === p) return;
    Haptics.selectionAsync();
    try {
      const updated = await HomeTPM.updatePreferences({ daily_pace: p });
      setPrefs(updated);
    } catch { Alert.alert(t('common.retry')); }
  };

  const onPickRobot = async (r: RobotType) => {
    if (!prefs || prefs.robot_type === r) return;
    Haptics.selectionAsync();
    try {
      const updated = await HomeTPM.updatePreferences({ robot_type: r });
      setPrefs(updated);
    } catch { Alert.alert(t('common.retry')); }
  };

  const onRegeneratePlan = async () => {
    const ok = await confirm({
      title: t('settings.regenerate_plan'),
      message: t('settings.regenerate_plan_body'),
      confirmText: t('settings.regenerate_plan_cta'),
      destructive: true,
    });
    if (!ok) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setBusyRegenerate(true);
    try {
      const res = await HomeTPM.regeneratePlan();
      Alert.alert(
        t('settings.regenerate_plan_done_title'),
        t('settings.regenerate_plan_done_body', {
          total: res.total_tasks_created,
          preserved: res.preserved_manual,
        }),
      );
    } catch {
      Alert.alert(t('common.retry'));
    } finally { setBusyRegenerate(false); }
  };

  const onRestartOnboarding = async () => {
    const ok = await confirm({
      title: t('settings.restart_onboarding'),
      message: t('settings.restart_onboarding_body'),
      confirmText: t('common.confirm'),
      destructive: true,
    });
    if (!ok) return;
    try { await storage.setItem('homeflow.onboarding.completed.v1', ''); } catch {}
    try { await HomeTPM.updatePreferences({ onboarding_completed: false }); } catch {}
    router.replace('/onboarding');
  };

  // GDPR data export — writes a JSON snapshot to a local file and hands it
  // to the OS share sheet. Works on iOS/Android; on web falls back to a
  // classic browser download.
  const onExportData = async () => {
    try {
      setExporting(true);
      Haptics.selectionAsync();
      const data = await HomeTPM.userExport();
      const json = JSON.stringify(data, null, 2);
      const filename = `HomeTPM-Export-${new Date().toISOString().slice(0, 10)}.json`;
      if (typeof (globalThis as any).document !== 'undefined') {
        // Web fallback — browser download.
        const blob = new (globalThis as any).Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = (globalThis as any).document.createElement('a');
        a.href = url; a.download = filename; a.click();
        URL.revokeObjectURL(url);
      } else {
        // Expo SDK 54: expo-file-system moved the legacy top-level API
        // (`.documentDirectory`, `.EncodingType`, `.writeAsStringAsync`)
        // to the `/legacy` sub-path. Using dynamic import keeps this
        // backwards-compatible if a future SDK removes the legacy shim.
        const FileSystem: any = await import('expo-file-system/legacy');
        const Sharing = await import('expo-sharing');
        const uri = `${FileSystem.documentDirectory}${filename}`;
        await FileSystem.writeAsStringAsync(uri, json, { encoding: FileSystem.EncodingType.UTF8 });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: t('settings.export_data') });
        } else {
          Alert.alert(t('settings.export_data'), t('settings.export_ok', { path: uri }));
        }
      }
    } catch (e: any) {
      Alert.alert(t('settings.export_data'), String(e?.message || e || 'export failed'));
    } finally {
      setExporting(false);
    }
  };

  // GDPR right to erasure — hard-deletes account + all home data server-side
  // (Apple 5.1.1(v) requires in-app account deletion for subscription apps).
  // Note: does NOT cancel Apple subscription — the user must do that from
  // Settings → Apple ID → Subscriptions. We surface this in the confirm text.
  const onDeleteAccount = async () => {
    const ok = await confirm({
      title: t('settings.delete_account'),
      message: t('settings.delete_account_confirm'),
      confirmText: t('settings.delete_account_cta'),
      destructive: true,
    });
    if (!ok) return;
    try {
      setDeleting(true);
      // New Nov 2026 flow: hits /api/auth/account which cascades sessions +
      // home data + memberships. RC logOut() detaches the account on-device.
      const { deleteAccount } = await import('@/src/auth/store');
      const { unlinkRevenueCatAccount } = await import('@/src/billing/revenuecat');
      await deleteAccount();
      try { await unlinkRevenueCatAccount(); } catch {}
      try { await storage.setItem('homeflow.onboarding.completed.v1', ''); } catch {}
      Alert.alert(t('settings.delete_account'), t('settings.delete_account_done'));
      router.replace('/sign-in');
    } catch (e: any) {
      Alert.alert(t('settings.delete_account'), String(e?.message || e || 'delete failed'));
    } finally {
      setDeleting(false);
    }
  };

  // Logout — end the current session, keep home data intact server-side so
  // the user can sign back in and resume. Also detaches RC on-device.
  const onLogout = async () => {
    const ok = await confirm({
      title: t('settings.logout', { defaultValue: 'Esci' }),
      message: t('settings.logout_confirm', {
        defaultValue: 'Vuoi uscire da HomeTPM? Potrai rientrare in qualsiasi momento con Sign in with Apple.',
      }),
      confirmText: t('settings.logout', { defaultValue: 'Esci' }),
    });
    if (!ok) return;
    try {
      const { logout } = await import('@/src/auth/store');
      const { unlinkRevenueCatAccount } = await import('@/src/billing/revenuecat');
      await logout();
      try { await unlinkRevenueCatAccount(); } catch {}
      router.replace('/sign-in');
    } catch (e: any) {
      Alert.alert(t('settings.logout', { defaultValue: 'Esci' }), String(e?.message || e));
    }
  };

  const onPickLang = async (l: 'system' | SupportedLang) => {
    Haptics.selectionAsync();
    await setLanguage(l);
    setLangPref(l);
  };

  const onPickTheme = async (p: ThemePref) => {
    Haptics.selectionAsync();
    await setPref(p);
  };

  const onReset = () => {
    Alert.alert(t('settings.reset_demo'), t('settings.reset_demo_body'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.confirm'), style: 'destructive', onPress: async () => {
          setBusyReset(true);
          try {
            await HomeTPM.resetDemo();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            Alert.alert(t('settings.reset_success'));
          } catch (e) {
            Alert.alert(String(e));
          } finally { setBusyReset(false); }
        }
      },
    ]);
  };

  const onToggleNotif = async (value: boolean) => {
    Haptics.selectionAsync();
    setNotifBusy(true);
    try {
      if (value) {
        const perm = await ensurePermissions(true);
        setNotifPermGranted(perm.granted);
        if (!perm.granted) {
          setNotifOn(false);
          if (!perm.canAskAgain) {
            Alert.alert(t('settings.notif_denied_title'), t('settings.notif_denied_body'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('photo.open_settings'), onPress: () => Linking.openSettings().catch(() => {}) },
            ]);
          }
          return;
        }
        await setNotificationsEnabled(true);
        setNotifOn(true);
        try {
          const all = await HomeTPM.tasks();
          await syncSchedule(all);
        } catch {}
      } else {
        await setNotificationsEnabled(false);
        await cancelAllHomeTPMNotifications();
        setNotifOn(false);
      }
    } finally { setNotifBusy(false); }
  };

  const themes: ThemePref[] = ['system', 'light', 'dark'];
  // Only expose fully-translated languages in the selector; other
  // locales remain available under the hood for legacy stored prefs
  // (they'll fall back to English until they hit 100% coverage).
  const langs: ('system' | SupportedLang)[] = ['system', ...COMPLETE_LANGS];
  const currentLangActive = (l: 'system' | SupportedLang) => l === langPref;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="settings-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="back-btn" onPress={() => router.back()} style={{ padding: spacing.sm }}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('settings.title')}</Text>
          <View style={{ width: 40 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}>
        {/* Appearance / Language */}
        <SectionTitle text={t('settings.appearance')} colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary }]}>
          <RowLabel text={t('settings.language')} colors={colors} />
          <View style={styles.chipsRow}>
            {langs.map(l => (
              <Chip
                key={l}
                label={l === 'system' ? t('language.system') : nativeLangName(l)}
                active={currentLangActive(l)}
                onPress={() => onPickLang(l)}
                colors={colors}
                testID={`lang-${l}`}
              />
            ))}
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, marginTop: spacing.md }]}>
          <RowLabel text={t('settings.theme')} colors={colors} />
          <View style={styles.chipsRow}>
            {themes.map(th => (
              <Chip
                key={th}
                label={t(`theme.${th}`)}
                active={pref === th}
                onPress={() => onPickTheme(th)}
                colors={colors}
                testID={`theme-${th}`}
              />
            ))}
          </View>
        </View>

        {/* Home style — 4 elegant levels */}
        <SectionTitle text={t('settings.house_profile')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.sm }}>
          {t('settings.house_profile_hint')}
        </Text>
        <View style={styles.chipRowCompact}>
          {(['minimalist', 'relaxed', 'balanced', 'impeccable'] as const).map(p => {
            const active = normalizeHouseProfile(prefs?.house_profile) === p;
            return (
              <Pressable
                key={p}
                testID={`house-profile-${p}`}
                disabled={busyProfile}
                onPress={() => onPickProfile(p)}
                style={[styles.chipCompact, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent', opacity: busyProfile ? 0.6 : 1 }]}
              >
                <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600', fontSize: 12 }} numberOfLines={1} adjustsFontSizeToFit>
                  {t(`onboarding.profile.${p}.title`)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Concrete preview of what the active profile means. Reads its copy
            from i18n so the text stays truly localised (no runtime math). */}
        {prefs?.house_profile && (
          <View style={[styles.profilePreview, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
              <Ionicons name="pulse-outline" size={16} color={colors.brandPrimary} />
              <Text style={[styles.profilePreviewTitle, { color: colors.onSurface }]}>
                {t(`onboarding.profile.${normalizeHouseProfile(prefs.house_profile)}.title`)}
              </Text>
            </View>
            <Text style={[styles.profilePreviewBody, { color: colors.onSurfaceSecondary }]}>
              {t(`settings.house_profile_preview.${normalizeHouseProfile(prefs.house_profile)}`)}
            </Text>
          </View>
        )}

        {/* House type — decorative Hero image on the "La tua casa" tab.
            Independent from real rooms; drives visual only. */}
        <Pressable
          testID="settings-house-type"
          onPress={() => router.push('/settings/house-type')}
          style={[styles.card, {
            backgroundColor: colors.surfaceSecondary,
            flexDirection: 'row',
            alignItems: 'center',
            marginTop: spacing.sm,
            padding: spacing.md,
            borderRadius: radius.md,
          }]}
        >
          <Ionicons name="home-outline" size={20} color={colors.brandPrimary} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 15 }}>
              {t('settings.house_type', { defaultValue: 'La tua casa' })}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
              {t('settings.house_type_hint', { defaultValue: 'Scegli la tipologia visualizzata sulla Home (monolocale, villa…)' })}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Regenerate plan — respects the ACTIVE rooms, appliances and profile.
            Only auto-generated tasks are recycled; user-created ones stay. */}
        <Pressable
          testID="regenerate-plan-btn"
          disabled={busyRegenerate}
          onPress={onRegeneratePlan}
          style={[styles.card, {
            backgroundColor: colors.surfaceSecondary,
            flexDirection: 'row',
            alignItems: 'center',
            marginTop: spacing.sm,
            borderWidth: 1,
            borderColor: colors.border,
            opacity: busyRegenerate ? 0.6 : 1,
          }]}
        >
          <Ionicons name={busyRegenerate ? 'hourglass-outline' : 'refresh-outline'} size={20} color={colors.brandPrimary} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>
              {t('settings.regenerate_plan')}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
              {t('settings.regenerate_plan_hint')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Home features — feature-gated task activation. Users can add or
            remove features here without restarting onboarding. When they
            change something we prompt them to regenerate the plan so the
            new/obsolete tasks appear/disappear accordingly. */}
        <SectionTitle text={t('settings.features_title')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.sm }}>
          {t('settings.features_hint')}
        </Text>
        <HomeFeaturesEditor
          prefs={prefs}
          colors={colors}
          onSave={async (features) => {
            try {
              const updated = await HomeTPM.updatePreferences({ home_features: features } as any);
              setPrefs(updated);
              const ok = await confirm({
                title: t('settings.features_regen_title'),
                message: t('settings.features_regen_body'),
                confirmText: t('settings.regenerate_plan_cta'),
              });
              if (ok) {
                setBusyRegenerate(true);
                try {
                  const res = await HomeTPM.regeneratePlan();
                  Alert.alert(
                    t('settings.regenerate_plan_done_title'),
                    t('settings.regenerate_plan_done_body', {
                      total: res.total_tasks_created,
                      preserved: res.preserved_manual,
                    }),
                  );
                } finally { setBusyRegenerate(false); }
              }
            } catch { Alert.alert(t('common.retry')); }
          }}
        />

        {/* Daily pace — 4 qualitative levels (no more minute ranges) */}
        <SectionTitle text={t('settings.daily_pace')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.sm }}>
          {t('settings.daily_pace_hint')}
        </Text>
        <View style={styles.chipRow}>
          {(['minimum', 'light', 'steady', 'intense'] as const).map(p => {
            const active = (prefs?.daily_pace ?? 'light') === p;
            return (
              <Pressable
                key={p}
                testID={`pace-${p}`}
                onPress={() => onPickPace(p)}
                style={[styles.chip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
              >
                <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600' }}>
                  {t(`onboarding.pace.${p}.title`)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Robot config — single question, 3 options */}
        <SectionTitle text={t('settings.robot_title')} colors={colors} />
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: -spacing.sm, marginBottom: spacing.sm }}>
          {t('settings.robot_hint')}
        </Text>
        <View style={styles.chipRow}>
          {(['none', 'vacuum', 'vacuum_mop'] as const).map(r => {
            const active = (prefs?.robot_type ?? 'none') === r;
            return (
              <Pressable
                key={r}
                testID={`robot-cfg-${r}`}
                onPress={() => onPickRobot(r)}
                style={[styles.chip, { backgroundColor: active ? colors.brandPrimary : colors.surfaceSecondary, borderColor: active ? colors.brandPrimary : 'transparent' }]}
              >
                <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurface, fontWeight: '600' }}>
                  {t(`onboarding.robot.${r}.title`)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Location — Weather + AI Assistant */}
        <SectionTitle text={t('settings.location_title')} colors={colors} />
        <Pressable
          testID="location-btn"
          onPress={() => setLocOpen(true)}
          style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center' }]}
        >
          <Ionicons name="location-outline" size={20} color={colors.brandPrimary} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>
              {prefs?.location?.label || t('settings.location_placeholder')}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
              {t('settings.location_hint')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Notifications */}
        <SectionTitle text={t('settings.notifications')} colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center' }]}>
          <Ionicons name="notifications-outline" size={20} color={colors.brandPrimary} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.notif_enable')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }} numberOfLines={2}>
              {notifOn && notifPermGranted ? t('settings.notif_active_hint') : t('settings.notif_inactive_hint')}
            </Text>
          </View>
          {notifBusy ? <ActivityIndicator color={colors.brandPrimary} /> : (
            <Switch
              testID="notif-toggle"
              value={notifOn && notifPermGranted}
              onValueChange={onToggleNotif}
              trackColor={{ false: colors.surfaceTertiary, true: colors.brandPrimary }}
              thumbColor={'#fff'}
            />
          )}
        </View>

        {/* Premium */}
        <SectionTitle text={t('premium.section_title')} colors={colors} />
        <Pressable
          testID="premium-btn"
          onPress={() => router.push(isPremium ? '/subscription-manage' : '/premium')}
          style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center' }]}
        >
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.brandPrimary + '22', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="sparkles" size={18} color={colors.brandPrimary} />
          </View>
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ color: colors.onSurface, fontWeight: '700' }}>
              {isPremium ? t('premium.manage') : t('premium.upgrade_cta')}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
              {isPremium ? t('premium.manage_sub') : t('premium.upgrade_sub')}
            </Text>
          </View>
          {isPremium && (
            <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, backgroundColor: '#34C759' + '22', marginRight: spacing.sm }}>
              <Text style={{ color: '#34C759', fontSize: 10, fontWeight: '800' }}>PREMIUM</Text>
            </View>
          )}
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Dev-only Premium toggle. Hidden entirely in production builds
            (`__DEV__` is false when Metro is run in production mode). Also
            defence-in-depth: the backend endpoint returns 403 if
            HOMEFLOW_ENV != "development". */}
        {__DEV__ && (
          <Pressable
            testID="dev-premium-toggle"
            onPress={async () => {
              try {
                await devToggle?.(!isPremium);
              } catch (e: any) {
                Alert.alert('Dev toggle', e?.response?.data?.detail || 'error');
              }
            }}
            style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm, borderWidth: 1, borderColor: '#FF9500' }]}
          >
            <Ionicons name="bug-outline" size={20} color="#FF9500" />
            <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: spacing.md, flex: 1 }}>
              {isPremium ? 'DEV · Disable Premium' : 'DEV · Enable Premium'}
            </Text>
            <Ionicons name="swap-horizontal" size={18} color={colors.onSurfaceTertiary} />
          </Pressable>
        )}

        {/* Data */}
        <SectionTitle text={t('settings.data')} colors={colors} />
        <Pressable
          testID="reset-demo-btn"
          onPress={onReset}
          disabled={busyReset}
          style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="refresh-outline" size={20} color={colors.error} />
          <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: spacing.md, flex: 1 }}>{t('settings.reset_demo')}</Text>
          {busyReset ? <ActivityIndicator color={colors.error} /> : <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />}
        </Pressable>

        <Pressable
          testID="restart-onboarding-btn"
          onPress={onRestartOnboarding}
          style={({ pressed }) => [styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1, marginTop: spacing.sm }]}
        >
          <Ionicons name="sparkles-outline" size={20} color={colors.brandPrimary} />
          <Text style={{ color: colors.onSurface, fontWeight: '600', marginLeft: spacing.md, flex: 1 }}>{t('settings.restart_onboarding')}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        {/* Privacy & Data (GDPR + App Store 5.1.1(v)) */}
        <SectionTitle text={t('settings.privacy_section')} colors={colors} />

        <Pressable
          testID="open-privacy"
          onPress={() => router.push('/legal/privacy')}
          style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', gap: spacing.md }]}
        >
          <Ionicons name="shield-checkmark-outline" size={22} color={colors.brandPrimary} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.privacy_policy')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('settings.privacy_policy_sub')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        <Pressable
          testID="open-terms"
          onPress={() => router.push('/legal/terms')}
          style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', gap: spacing.md }]}
        >
          <Ionicons name="document-text-outline" size={22} color={colors.brandPrimary} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.terms')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('settings.terms_sub')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />
        </Pressable>

        <Pressable
          testID="export-data-btn"
          onPress={onExportData}
          disabled={exporting}
          style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', alignItems: 'center', gap: spacing.md, opacity: exporting ? 0.6 : 1 }]}
        >
          <Ionicons name="download-outline" size={22} color={colors.brandPrimary} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.export_data')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('settings.export_data_sub')}</Text>
          </View>
          {exporting
            ? <ActivityIndicator size="small" color={colors.brandPrimary} />
            : <Ionicons name="chevron-forward" size={18} color={colors.onSurfaceTertiary} />}
        </Pressable>

        <Pressable
          testID="delete-account-btn"
          onPress={onDeleteAccount}
          disabled={deleting}
          style={[styles.card, { backgroundColor: '#FF3B3011', borderColor: '#FF3B3033', borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, opacity: deleting ? 0.6 : 1 }]}
        >
          <Ionicons name="trash-outline" size={22} color="#FF3B30" />
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#FF3B30', fontWeight: '700' }}>{t('settings.delete_account')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{t('settings.delete_account_sub')}</Text>
          </View>
          {deleting && <ActivityIndicator size="small" color="#FF3B30" />}
        </Pressable>

        {/* Logout — safer than delete: just ends the session, keeps data. */}
        <Pressable
          testID="logout-btn"
          onPress={onLogout}
          style={[styles.card, {
            backgroundColor: colors.surfaceSecondary,
            borderColor: colors.border,
            borderWidth: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            marginTop: spacing.sm,
          }]}
        >
          <Ionicons name="log-out-outline" size={22} color={colors.onSurfaceSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onSurface, fontWeight: '700' }}>
              {t('settings.logout', { defaultValue: 'Esci dal tuo account' })}
            </Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
              {t('settings.logout_sub', {
                defaultValue: 'Termina la sessione. La tua casa e i tuoi dati restano collegati al tuo account HomeTPM.',
              })}
            </Text>
          </View>
        </Pressable>

        {/* About */}
        <SectionTitle text={t('settings.about')} colors={colors} />
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
          <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{t('settings.version')}</Text>
          <Text style={{ color: colors.onSurfaceTertiary }}>{Constants.expoConfig?.version ?? '1.0.0'}</Text>
        </View>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textAlign: 'center', marginTop: spacing.lg }}>
          HomeTPM · {i18n.language.toUpperCase()}
        </Text>
      </ScrollView>

      {/* Location picker modal — used by the Weather + AI Assistant features */}
      <Modal visible={locOpen} transparent animationType="fade" onRequestClose={() => setLocOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.surface }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Ionicons name="location" size={22} color={colors.brandPrimary} />
              <Text style={{ color: colors.onSurface, fontSize: 18, fontWeight: '700', flex: 1 }}>{t('settings.location_title')}</Text>
              <Pressable onPress={() => setLocOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.onSurfaceTertiary} />
              </Pressable>
            </View>
            <View style={[styles.locInput, { backgroundColor: colors.surfaceSecondary, marginTop: spacing.md }]}>
              <Ionicons name="search-outline" size={18} color={colors.onSurfaceTertiary} />
              <TextInput
                autoFocus
                testID="settings-loc-search"
                value={locQuery}
                onChangeText={setLocQuery}
                placeholder={t('onboarding.location.placeholder')}
                placeholderTextColor={colors.onSurfaceTertiary}
                style={{ flex: 1, marginLeft: spacing.sm, color: colors.onSurface, fontSize: 15 }}
              />
              {locSearching && <ActivityIndicator size="small" color={colors.brandPrimary} />}
            </View>
            <ScrollView style={{ maxHeight: 320, marginTop: spacing.sm }}>
              {locResults.map((r, idx) => (
                <Pressable
                  key={`${r.name}-${idx}`}
                  testID={`settings-loc-${idx}`}
                  onPress={() => pickLocation(r)}
                  style={[styles.locResult, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <Ionicons name="location-outline" size={18} color={colors.onSurfaceTertiary} />
                  <View style={{ flex: 1, marginLeft: spacing.sm }}>
                    <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{r.name}</Text>
                    <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>
                      {[r.admin1, r.country].filter(Boolean).join(', ')}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function SectionTitle({ text, colors }: { text: string; colors: any }) {
  return <Text style={{ color: colors.onSurfaceTertiary, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6, marginTop: spacing.xl, marginBottom: spacing.sm, marginLeft: spacing.sm }}>{text}</Text>;
}

function RowLabel({ text, colors }: { text: string; colors: any }) {
  return <Text style={{ color: colors.onSurface, fontWeight: '600', fontSize: 15 }}>{text}</Text>;
}

function Chip({ label, active, onPress, colors, testID }: { label: string; active: boolean; onPress: () => void; colors: any; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={{
        height: 34, paddingHorizontal: spacing.md, borderRadius: radius.pill,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: active ? colors.brandPrimary : colors.surface,
        borderWidth: 1, borderColor: active ? colors.brandPrimary : colors.border,
        flexShrink: 0,
      }}
    >
      <Text style={{ color: active ? colors.onBrandPrimary : colors.onSurfaceSecondary, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

// ── Home Features editor ────────────────────────────────────────────────
// Lets the user toggle feature flags AFTER onboarding, and triggers a
// controlled plan regeneration on save. Visually consistent with the rest
// of the settings screen (SectionTitle + chip-like toggles + save CTA).
const SETTINGS_FEATURE_OPTIONS: { key: string; labelKey: string; icon: keyof typeof Ionicons.glyphMap; accent: string }[] = [
  { key: 'plants',            labelKey: 'onboarding.features.plants.label',            icon: 'leaf-outline',     accent: '#5FA855' },
  { key: 'garden',            labelKey: 'onboarding.features.garden.label',            icon: 'flower-outline',   accent: '#4A8F3A' },
  { key: 'hedges',            labelKey: 'onboarding.features.hedges.label',            icon: 'cut-outline',      accent: '#6E9A56' },
  { key: 'outdoor_furniture', labelKey: 'onboarding.features.outdoor_furniture.label', icon: 'cafe-outline',     accent: '#C97828' },
  { key: 'car',               labelKey: 'onboarding.features.car.label',               icon: 'car-outline',      accent: '#6E6E75' },
  { key: 'fireplace',         labelKey: 'onboarding.features.fireplace.label',         icon: 'flame-outline',    accent: '#D0623C' },
  { key: 'barbecue',          labelKey: 'onboarding.features.barbecue.label',          icon: 'flame-outline',    accent: '#B3572A' },
  { key: 'pool',              labelKey: 'onboarding.features.pool.label',              icon: 'water-outline',    accent: '#4C86BE' },
];

function HomeFeaturesEditor({
  prefs, colors, onSave,
}: {
  prefs: Preferences | null;
  colors: any;
  onSave: (features: string[]) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLocal(new Set(prefs?.home_features || []));
    setDirty(false);
  }, [prefs?.home_features]);

  const toggle = (k: string) => {
    Haptics.selectionAsync();
    setLocal(prev => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(Array.from(local));
      setDirty(false);
    } finally { setSaving(false); }
  };

  return (
    <View>
      <View style={{ gap: spacing.sm }}>
        {SETTINGS_FEATURE_OPTIONS.map(f => {
          const on = local.has(f.key);
          return (
            <Pressable
              key={f.key}
              testID={`settings-feature-${f.key}`}
              onPress={() => toggle(f.key)}
              style={{
                flexDirection: 'row', alignItems: 'center',
                paddingVertical: 12, paddingHorizontal: spacing.md,
                borderRadius: radius.md,
                backgroundColor: on ? f.accent + '14' : colors.surfaceSecondary,
                borderWidth: 1, borderColor: on ? f.accent : colors.border,
              }}
            >
              <View style={{
                width: 34, height: 34, borderRadius: 17,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: on ? f.accent : f.accent + '1F',
              }}>
                <Ionicons name={f.icon} size={18} color={on ? colors.onBrandPrimary : f.accent} />
              </View>
              <Text style={{ flex: 1, marginLeft: spacing.md, color: colors.onSurface, fontWeight: '600' }}>
                {t(f.labelKey)}
              </Text>
              <Switch
                value={on}
                onValueChange={() => toggle(f.key)}
                thumbColor={colors.onBrandPrimary}
                trackColor={{ true: f.accent, false: colors.border }}
              />
            </Pressable>
          );
        })}
      </View>
      {dirty && (
        <Pressable
          testID="settings-features-save"
          onPress={save}
          disabled={saving}
          style={{
            marginTop: spacing.md,
            backgroundColor: colors.brandPrimary,
            borderRadius: radius.pill,
            paddingVertical: 12,
            alignItems: 'center',
            opacity: saving ? 0.75 : 1,
          }}
        >
          {saving ? (
            <ActivityIndicator color={colors.onBrandPrimary} />
          ) : (
            <Text style={{ color: colors.onBrandPrimary, fontWeight: '700' }}>
              {t('settings.features_save')}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { fontSize: 20, fontWeight: '700' },
  card: { borderRadius: radius.md, padding: spacing.lg },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  chipRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  // Compact single-row variant for 4 chips — smaller gap, no wrap.
  chipRowCompact: { flexDirection: 'row', gap: 6, flexWrap: 'nowrap' },
  chip: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, minWidth: 90 },
  chipCompact: { flexBasis: 0, flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 4, borderRadius: radius.pill, borderWidth: 1 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  modalCard: { width: '100%', maxWidth: 420, borderRadius: radius.lg, padding: spacing.xl },
  locInput: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md },
  locResult: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  profilePreview: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  profilePreviewTitle: { fontSize: 13, fontWeight: '700', marginLeft: 6 },
  profilePreviewBody: { fontSize: 13, lineHeight: 19 },
});
