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

// Fallback period label derived from the plan KEY, used ONLY when the
// RevenueCat package is not yet loaded so the two plan cards still show
// something readable ("al mese" / "all'anno") while the numeric price is
// skeletoned out. Once the pkg loads we switch to `pkg.period` (same
// pattern used in subscription-manage.tsx) so weekly / non-standard
// periods stay correct.
const FALLBACK_PER_I18N: Record<PlanKey, string> = {
  monthly: 'per_month',
  yearly: 'per_year',
};

function pickPackage(packages: PricedPackage[], key: PlanKey): PricedPackage | null {
  if (!packages.length) return null;
  const period = key === 'yearly' ? 'ANNUAL' : 'MONTHLY';
  return packages.find(p => p.period === period)
      || packages.find(p => p.product_id.includes(key))
      || null;
}

// Derive the period suffix (e.g. "al mese", "all'anno", "a settimana")
// from the RC package's `period` ENUM — same approach as
// subscription-manage.tsx. Returns null when the pkg is not yet loaded
// so callers can render a skeleton or fall back to the plan-key label.
function periodLabelFromPkg(pkg: PricedPackage | null, t: (k: string, o?: any) => string): string | null {
  if (!pkg) return null;
  const raw = String(pkg.period || '').toUpperCase();
  if (raw === 'MONTHLY') return t('premium.per_month');
  if (raw === 'ANNUAL')  return t('premium.per_year');
  if (raw === 'WEEKLY')  return t('premium.per_week', { defaultValue: t('premium.per_month') });
  // Non-standard period (lifetime, semi-annual, etc.) — surface the raw
  // value rather than silently mislabeling it.
  return pkg.period || null;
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

  const priceOf = (key: PlanKey): string | null => {
    const pkg = key === 'yearly' ? yearlyPkg : monthlyPkg;
    // Return null (never a hardcoded fallback) when the RC price_string
    // is missing/empty. The PlanCard renders a skeleton in that case so
    // no invented number is ever shown to the user, and the store's
    // localized currency + amount are the single source of truth.
    const ps = pkg?.price_string?.trim();
    return ps ? ps : null;
  };

  const perOf = (key: PlanKey): string => {
    const pkg = key === 'yearly' ? yearlyPkg : monthlyPkg;
    // Prefer the period derived from the RC package (same pattern as
    // subscription-manage.tsx). Only fall back to the plan-key label
    // when the pkg is not yet loaded, so the card layout doesn't shift
    // once the SDK response arrives.
    const fromPkg = periodLabelFromPkg(pkg, t);
    if (fromPkg) return fromPkg;
    return t(`premium.${FALLBACK_PER_I18N[key]}`);
  };

  // Compute yearly savings ONLY when both real prices are available.
  // Returns null otherwise — the badge is hidden in that case, no
  // hardcoded percentage is ever displayed.
  const yearlySavings = useMemo((): number | null => {
    if (!monthlyPkg || !yearlyPkg) return null;
    if (monthlyPkg.price <= 0 || yearlyPkg.price <= 0) return null;
    const monthlyAnnualised = monthlyPkg.price * 12;
    if (monthlyAnnualised <= 0) return null;
    const pct = Math.round(100 - (yearlyPkg.price / monthlyAnnualised) * 100);
    return pct > 0 ? pct : null;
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
          <Pressable
            onLongPress={async () => {
              // Hidden diagnostic entry point (Oct 2026 · TestFlight $3.99
              // pricing incident). Long-press the hero badge → open a
              // no-secrets snapshot of everything RevenueCat currently
              // knows about the store, keys, offering, packages and
              // priceString. Present in DEV **and** TestFlight builds so
              // Dario can copy-paste the payload from a real device
              // during App Store review; hidden from ordinary users.
              try {
                const snap = await debugSnapshot();
                // Trim to short human-readable payload for Alert copy.
                const summary = [
                  `key: ${snap.api_key}`,
                  `kind: ${snap.key_kind}`,
                  `bundle: ${snap.bundle_id}`,
                  `dev: ${(snap as any).__DEV__}`,
                  `packages: ${JSON.stringify((snap.offerings as any)?.packages || [], null, 2)}`,
                ].join('\n');
                Alert.alert('RC debug', summary);
              } catch (e: any) {
                Alert.alert('RC debug', String(e?.message || e));
              }
            }}
            delayLongPress={800}
            style={[styles.heroBadge, { backgroundColor: colors.brandPrimary }]}
          >
            <Ionicons name="sparkles" size={22} color={colors.onBrandPrimary} />
          </Pressable>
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
                badge={yearlySavings != null ? t('premium.plan_save_badge', { pct: yearlySavings }) : null}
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

              {/* Trial pill/note removed for Build 127 (Apple trial fix).
                  Introductory Offers ("Free trial 7 days") have been removed
                  from App Store Connect + Google Play Console — no in-app copy
                  should advertise a trial anymore. Subscription is now a
                  standard recurring purchase without any free period.
                  If you need to re-introduce a trial in a future build,
                  restore this block AND re-enable the Introductory Offer
                  on the subscription products. */}

              <Pressable
                testID="subscribe-btn"
                onPress={subscribe}
                disabled={busy || !pickedPkg}
                style={[styles.cta, { backgroundColor: colors.brandPrimary, opacity: (busy || !pickedPkg) ? 0.6 : 1, marginTop: spacing.md }]}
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

function PlanCard({ title, price, per, sub, active, badge, onPress, testID, colors }: {
  title: string;
  price: string | null;
  per: string;
  sub: string;
  active: boolean;
  badge?: string | null;
  onPress: () => void;
  testID?: string;
  colors: any;
}) {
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
          {badge ? (
            <View style={[styles.badge, { backgroundColor: '#34C759' }]}>
              <Text style={{ color: 'white', fontSize: 10, fontWeight: '800' }}>{badge}</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>{sub}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        {price ? (
          <Text style={{ color: colors.onSurface, fontSize: 20, fontWeight: '800' }}>{price}</Text>
        ) : (
          // Skeleton bar shown while the RC price_string is being fetched
          // — NEVER a hardcoded fallback like "€ 3,99". Same width as a
          // typical price so the layout doesn't shift when the real
          // number arrives.
          <View
            testID={`${testID}-price-skeleton`}
            style={{
              width: 68,
              height: 20,
              borderRadius: 6,
              backgroundColor: colors.onSurfaceTertiary + '20',
              marginBottom: 2,
            }}
          />
        )}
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
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 999, marginTop: spacing.lg, ...elevation.card },
  legal: { fontSize: 10, textAlign: 'center', marginTop: spacing.md, lineHeight: 15, paddingHorizontal: spacing.md },
});
