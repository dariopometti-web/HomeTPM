import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, Platform, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useSubscription } from '@/src/subscription-context';
import { PricedPackage, debugSnapshot } from '@/src/billing/revenuecat';
import { LegalLinksRow } from '@/src/legal/LegalLinksRow';

type PlanKey = 'monthly' | 'yearly';

// Placeholder prices used when the RevenueCat SDK isn't available (web
// preview, Expo Go). Once you deploy a native build these get replaced by
// real store prices via `pkg.price_string`.
const FALLBACK_PRICES: Record<PlanKey, { price: string; per: string }> = {
  monthly: { price: '€ 3,99', per: 'per_month' },
  yearly:  { price: '€ 29,99', per: 'per_year' },
};

function pickPackage(packages: PricedPackage[], key: PlanKey): PricedPackage | null {
  if (!packages.length) return null;
  const period = key === 'yearly' ? 'ANNUAL' : 'MONTHLY';
  return packages.find(p => p.period === period)
      || packages.find(p => p.product_id.includes(key))
      || null;
}

export default function PremiumScreen() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const router = useRouter();
  const {
    isPremium, refresh,
    packages, packagesLoading, loadPackages,
    purchase, restore, purchasesSupported,
  } = useSubscription();
  const [picked, setPicked] = useState<PlanKey>('yearly');
  const [busy, setBusy] = useState(false);

  useEffect(() => { loadPackages(); }, [loadPackages]);

  const monthlyPkg = useMemo(() => pickPackage(packages, 'monthly'), [packages]);
  const yearlyPkg = useMemo(() => pickPackage(packages, 'yearly'), [packages]);

  const pickedPkg = picked === 'yearly' ? yearlyPkg : monthlyPkg;

  const priceOf = (key: PlanKey) => {
    const pkg = key === 'yearly' ? yearlyPkg : monthlyPkg;
    return pkg?.price_string || FALLBACK_PRICES[key].price;
  };

  const perOf = (key: PlanKey) => t(`premium.${FALLBACK_PRICES[key].per}`);

  // Compute yearly savings dynamically from real prices when available.
  const yearlySavings = useMemo(() => {
    if (!monthlyPkg || !yearlyPkg) return 37;
    const monthlyAnnualised = monthlyPkg.price * 12;
    if (monthlyAnnualised <= 0) return 37;
    return Math.max(0, Math.round(100 - (yearlyPkg.price / monthlyAnnualised) * 100));
  }, [monthlyPkg, yearlyPkg]);

  const subscribe = async () => {
    Haptics.selectionAsync();

    // Preview / Expo Go / web → no native SDK. Explain to the user and
    // suggest the dev-toggle in Settings for local testing.
    if (!purchasesSupported) {
      Alert.alert(
        t('premium.iap_soon_title'),
        Platform.OS === 'web'
          ? t('premium.iap_web_body')
          : t('premium.iap_soon_body'),
      );
      return;
    }

    // Real device without a matching package (offering not yet configured
    // on the RC dashboard, or store products not approved).
    if (!pickedPkg) {
      Alert.alert(t('premium.iap_soon_title'), t('premium.no_packages_body'));
      return;
    }

    try {
      setBusy(true);
      const result = await purchase(pickedPkg);
      if (result.status === 'purchased') {
        await refresh();
        Alert.alert(t('premium.thanks_title'), t('premium.thanks_body'));
        router.back();
      } else if (result.status === 'cancelled') {
        // Silent — user chose to bail out of the payment sheet.
      } else if (result.status === 'restored') {
        await refresh();
        Alert.alert(t('premium.restore_title'), t('premium.restore_ok'));
      } else {
        Alert.alert(t('premium.purchase_error_title'), result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const onRestore = async () => {
    Haptics.selectionAsync();
    if (!purchasesSupported) {
      Alert.alert(t('premium.restore_title'), t('premium.restore_body'));
      return;
    }
    try {
      setBusy(true);
      const result = await restore();
      if (result.status === 'restored' && result.entitlements.length > 0) {
        Alert.alert(t('premium.restore_title'), t('premium.restore_ok'));
      } else if (result.status === 'restored') {
        Alert.alert(t('premium.restore_title'), t('premium.restore_none'));
      } else if (result.status === 'error') {
        Alert.alert(t('premium.restore_title'), result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const FEATURES: { icon: keyof typeof Ionicons.glyphMap; k: string }[] = [
    { icon: 'sparkles-outline', k: 'chat' },
    { icon: 'bulb-outline', k: 'advice' },
    { icon: 'thermometer-outline', k: 'weather_aware' },
    { icon: 'construct-outline', k: 'maintenance_aware' },
    { icon: 'shield-checkmark-outline', k: 'proactive' },
    { icon: 'infinite-outline', k: 'unlimited' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="premium-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <Pressable testID="close-premium" onPress={() => router.back()} hitSlop={10} style={{ padding: spacing.sm }}>
            <Ionicons name="close" size={26} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ paddingBottom: 60 }} showsVerticalScrollIndicator={false}>
        {/* Hero */}
        <LinearGradient
          colors={[colors.brandPrimary + '22', colors.brandPrimary + '05', 'transparent']}
          style={styles.hero}
        >
          <View style={[styles.heroBadge, { backgroundColor: colors.brandPrimary }]}>
            <Ionicons name="sparkles" size={22} color={colors.onBrandPrimary} />
          </View>
          <Text style={[styles.heroTitle, { color: colors.onSurface }]}>{t('premium.hero_title')}</Text>
          <Text style={[styles.heroSub, { color: colors.onSurfaceSecondary }]}>{t('premium.hero_sub')}</Text>
          {isPremium && (
            <View style={[styles.activeBadge, { backgroundColor: '#34C759' + '22', borderColor: '#34C759' }]}>
              <Ionicons name="checkmark-circle" size={16} color="#34C759" />
              <Text style={{ color: '#34C759', fontWeight: '700', fontSize: 13, marginLeft: 6 }}>
                {t('premium.active_badge')}
              </Text>
            </View>
          )}
        </LinearGradient>

        {/* Features grid */}
        <View style={{ paddingHorizontal: spacing.xl }}>
          <Text style={[styles.section, { color: colors.onSurface }]}>{t('premium.features_title')}</Text>
          <View style={{ gap: spacing.sm }}>
            {FEATURES.map(f => (
              <View key={f.k} style={[styles.featureRow, { backgroundColor: colors.surfaceSecondary }]}>
                <View style={[styles.featureIcon, { backgroundColor: colors.brandPrimary + '22' }]}>
                  <Ionicons name={f.icon} size={20} color={colors.brandPrimary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 15 }}>
                    {t(`premium.feature_${f.k}_title`)}
                  </Text>
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2, lineHeight: 17 }}>
                    {t(`premium.feature_${f.k}_body`)}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Comparison Free vs Premium */}
          <Text style={[styles.section, { color: colors.onSurface }]}>{t('premium.compare_title')}</Text>
          <View style={[styles.compareCard, { backgroundColor: colors.surfaceSecondary }]}>
            <CompareRow label={t('premium.compare_dashboard')} free premium colors={colors} />
            <CompareRow label={t('premium.compare_tasks')} free premium colors={colors} />
            <CompareRow label={t('premium.compare_appliances')} free premium colors={colors} />
            <CompareRow label={t('premium.compare_weather')} free premium colors={colors} />
            <CompareRow label={t('premium.compare_insights')} free premium colors={colors} />
            <CompareRow label={t('premium.compare_ai_chat')} free={false} premium colors={colors} />
            <CompareRow label={t('premium.compare_ai_advice')} free={false} premium colors={colors} />
          </View>

          {/* Plans */}
          {!isPremium && (
            <>
              <Text style={[styles.section, { color: colors.onSurface }]}>{t('premium.pick_plan')}</Text>
              <PlanCard
                testID="plan-monthly"
                title={t('premium.plan_monthly')}
                price={priceOf('monthly')}
                per={perOf('monthly')}
                sub={t('premium.plan_monthly_sub')}
                active={picked === 'monthly'}
                onPress={() => setPicked('monthly')}
                colors={colors}
              />
              <PlanCard
                testID="plan-yearly"
                title={t('premium.plan_yearly')}
                price={priceOf('yearly')}
                per={perOf('yearly')}
                sub={t('premium.plan_yearly_sub')}
                badge={t('premium.plan_save_badge', { pct: yearlySavings })}
                active={picked === 'yearly'}
                onPress={() => setPicked('yearly')}
                colors={colors}
              />

              {packagesLoading && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm }}>
                  <ActivityIndicator size="small" color={colors.brandPrimary} />
                  <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, marginLeft: 6 }}>
                    {t('premium.loading_packages')}
                  </Text>
                </View>
              )}

              {/* Free-trial hook — configured server-side on App Store Connect
                  and Play Console. The pill is shown regardless: for the app
                  store review checklist, and because the trial is offered
                  even in sandbox with any newly created subscription. */}
              <View style={[styles.trialPill, { backgroundColor: colors.brandPrimary + '18', borderColor: colors.brandPrimary + '55' }]}>
                <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 13, textAlign: 'center' }}>
                  {t('premium.trial_pill', { price: priceOf(picked) })}
                </Text>
              </View>

              <Pressable
                testID="subscribe-btn"
                onPress={subscribe}
                disabled={busy}
                style={[styles.cta, { backgroundColor: colors.brandPrimary, opacity: busy ? 0.6 : 1 }]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={colors.onBrandPrimary} />
                ) : (
                  <>
                    <Ionicons name="sparkles" size={18} color={colors.onBrandPrimary} />
                    <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 16, marginLeft: 8 }}>
                      {t('premium.subscribe_cta')}
                    </Text>
                  </>
                )}
              </Pressable>

              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, textAlign: 'center', marginTop: 8, lineHeight: 16 }}>
                {t('premium.trial_note')}
              </Text>

              <Pressable testID="restore-btn" onPress={onRestore} disabled={busy} style={{ alignItems: 'center', padding: spacing.md, marginTop: 4 }}>
                <Text style={{ color: colors.onSurfaceSecondary, fontSize: 13, fontWeight: '600' }}>
                  {t('premium.restore_cta')}
                </Text>
              </Pressable>

              {/* --- FASE 6 diagnostic — visible only in TestFlight/dev via
                   EXPO_PUBLIC_SHOW_RC_DEBUG=1. In production builds this env
                   var is absent so the button is not rendered. Long-press
                   also prints the snapshot to console for capture via Xcode. --- */}
              {(__DEV__ || process.env.EXPO_PUBLIC_SHOW_RC_DEBUG === '1') && (
              <Pressable
                testID="rc-debug-btn"
                onLongPress={async () => {
                  const snap = await debugSnapshot();
                  console.warn('[revenuecat debug]', JSON.stringify(snap, null, 2));
                  Alert.alert(
                    'RevenueCat debug',
                    JSON.stringify(snap, null, 2).slice(0, 3500),
                    [{ text: 'OK' }],
                  );
                }}
                onPress={async () => {
                  const snap = await debugSnapshot();
                  Alert.alert(
                    'RevenueCat debug',
                    JSON.stringify(snap, null, 2).slice(0, 3500),
                    [{ text: 'OK' }],
                  );
                }}
                style={{ alignItems: 'center', paddingVertical: 6 }}
              >
                <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11, opacity: 0.7 }}>
                  Debug RC info
                </Text>
              </Pressable>
              )}

              <Text style={[styles.legal, { color: colors.onSurfaceTertiary }]}>
                {t('premium.legal')}
              </Text>

              {/* Apple 3.1.2(c) — Privacy Policy + EULA links required on the
                  paywall of any auto-renewable-subscription app. */}
              <LegalLinksRow />
            </>
          )}

          {isPremium && (
            <Pressable
              testID="manage-btn"
              onPress={() => router.back()}
              style={[styles.cta, { backgroundColor: colors.brandPrimary, marginTop: spacing.xl }]}
            >
              <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 16 }}>
                {t('premium.back_home_cta')}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function CompareRow({ label, free, premium, colors }: { label: string; free: boolean; premium: boolean; colors: any }) {
  return (
    <View style={styles.compareRow}>
      <Text style={{ color: colors.onSurface, flex: 1, fontSize: 14 }}>{label}</Text>
      <View style={{ width: 60, alignItems: 'center' }}>
        <Ionicons name={free ? 'checkmark-circle' : 'close-circle-outline'} size={20} color={free ? '#34C759' : '#C7C7CC'} />
      </View>
      <View style={{ width: 60, alignItems: 'center' }}>
        <Ionicons name={premium ? 'checkmark-circle' : 'close-circle-outline'} size={20} color={premium ? colors.brandPrimary : '#C7C7CC'} />
      </View>
    </View>
  );
}

function PlanCard({ title, price, per, sub, active, badge, onPress, testID, colors }: any) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      style={[styles.plan, {
        backgroundColor: active ? colors.brandPrimary + '10' : colors.surfaceSecondary,
        borderColor: active ? colors.brandPrimary : 'transparent',
      }]}
    >
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 15 }}>{title}</Text>
          {badge && (
            <View style={[styles.badge, { backgroundColor: '#34C759' }]}>
              <Text style={{ color: 'white', fontSize: 10, fontWeight: '800' }}>{badge}</Text>
            </View>
          )}
        </View>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{sub}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: colors.onSurface, fontSize: 20, fontWeight: '800' }}>{price}</Text>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 11 }}>{per}</Text>
      </View>
      {active && (
        <View style={{ marginLeft: spacing.sm }}>
          <Ionicons name="checkmark-circle" size={22} color={colors.brandPrimary} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'flex-end', padding: spacing.md },
  hero: { alignItems: 'center', paddingTop: spacing.xl, paddingBottom: spacing.xxl, paddingHorizontal: spacing.xl },
  heroBadge: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  heroTitle: { fontSize: 32, fontWeight: '800', letterSpacing: -0.8, textAlign: 'center' },
  heroSub: { fontSize: 15, textAlign: 'center', marginTop: spacing.sm, lineHeight: 20, paddingHorizontal: spacing.md },
  activeBadge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, marginTop: spacing.md },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', marginTop: spacing.xl, marginBottom: spacing.md },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md },
  featureIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  compareCard: { padding: spacing.md, borderRadius: radius.md },
  compareRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  plan: { flexDirection: 'row', alignItems: 'center', padding: spacing.lg, borderRadius: radius.md, borderWidth: 2, marginBottom: spacing.sm },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  trialPill: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1, marginTop: spacing.md },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 999, marginTop: spacing.lg, ...elevation.card },
  legal: { fontSize: 10, textAlign: 'center', marginTop: spacing.md, lineHeight: 15, paddingHorizontal: spacing.md },
});
