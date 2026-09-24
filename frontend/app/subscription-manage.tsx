/**
 * Subscription management page — FASE 6.3
 *
 * Shows: current plan, active/expired status, next renewal date, price/period,
 * "Manage subscription" (opens native Apple/Google management URL) and
 * "Restore purchases" (real RevenueCat restore).
 *
 * SOURCE OF TRUTH (Nov 2026 fix):
 * RevenueCat CustomerInfo — read via `getActiveSubscriptionSnapshot()` — is
 * the primary source for `productIdentifier`, `expirationDate`, `willRenew`,
 * `autoRenewingProductId` and `managementURL`. The backend
 * `/subscription/status` is only used as a fallback for web/Expo Go/DEV
 * previews where the native SDK isn't available. This fixes the bug where a
 * user who switched Monthly → Yearly still saw "Monthly · $3.99 / mese":
 * the backend cache lagged (rc-sync V2 doesn't always populate product_id
 * for entitlement items), but CustomerInfo already reflected the switch.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect } from 'expo-router';

import { useSubscription } from '@/src/subscription-context';
import {
  getManagementURL,
  getActiveSubscriptionSnapshot,
  type ActiveSubSnapshot,
} from '@/src/billing/revenuecat';
import { HomeTPM } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';
import { LegalLinksRow } from '@/src/legal/LegalLinksRow';

export default function SubscriptionManageScreen() {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const {
    status, tier, isPremium, packages, loadPackages, restore, refresh, purchase,
  } = useSubscription();

  const [busy, setBusy] = useState(false);
  const [manageUrl, setManageUrl] = useState<string | null>(null);

  // RC CustomerInfo snapshot — the primary source of truth for this screen.
  // `null` means either "not yet loaded" (first render) or "SDK unavailable"
  // (web/Expo Go); in both cases we fall back to `status` from the backend.
  const [rcSnapshot, setRcSnapshot] = useState<ActiveSubSnapshot | null>(null);

  // Read the RC CustomerInfo. Runs on mount, on focus (return from a
  // native manage-subscription flow), and after purchase/restore.
  const refreshRcSnapshot = useCallback(async () => {
    try {
      const snap = await getActiveSubscriptionSnapshot();
      setRcSnapshot(snap);
      if (snap?.managementURL) setManageUrl(snap.managementURL);
    } catch { /* SDK not available → keep backend fallback */ }
  }, []);

  useEffect(() => {
    refresh();
    if (packages.length === 0) loadPackages();
    // Kick off both sources in parallel — whichever resolves first paints.
    refreshRcSnapshot();
    getManagementURL().then(u => u && setManageUrl(u)).catch(() => {});
  }, [refresh, loadPackages, packages.length, refreshRcSnapshot]);

  // Re-read the RC snapshot every time the screen regains focus. This
  // covers the killed-app relaunch case AND the "user tapped Manage → came
  // back after a plan change made in Settings" case, where the switch is
  // known to CustomerInfo before the webhook has landed.
  useFocusEffect(
    useCallback(() => {
      refreshRcSnapshot();
      refresh();
    }, [refreshRcSnapshot, refresh])
  );

  // ------------------------------------------------------------------
  // Effective plan facts — RC snapshot wins ENTIRELY when present.
  // Backend `status` is only consulted when the SDK is unavailable
  // (web/Expo Go/DEV). Field-level mixing would let a stale backend value
  // (e.g. a leftover `auto_renew_product_id`) leak past a fresh RC read.
  // ------------------------------------------------------------------
  const effectiveProductId: string | null = rcSnapshot
    ? rcSnapshot.productIdentifier
    : (status?.product_id ?? null);
  const effectiveAutoRenewProductId: string | null = rcSnapshot
    ? rcSnapshot.autoRenewingProductId
    : (status?.auto_renew_product_id && status.auto_renew_product_id !== status.product_id
        ? status.auto_renew_product_id
        : null);
  const effectiveExpiresAt: Date | null = rcSnapshot
    ? rcSnapshot.expirationDate
    : (status?.expires_at ? new Date(status.expires_at) : null);
  const effectiveWillRenew: boolean = rcSnapshot
    ? rcSnapshot.willRenew
    : !!status?.will_renew;

  const currentPackage = useMemo(() => {
    // Match by productIdentifier first (RC-authoritative). Fall back to the
    // first package only when we truly can't identify the active product —
    // this is what used to freeze the UI on "Monthly" post-switch.
    if (!effectiveProductId) return packages[0];
    return packages.find(p => p.product_id === effectiveProductId) || packages[0];
  }, [packages, effectiveProductId]);

  // Sibling package = the OTHER plan in the same subscription group (monthly
  // when currently on annual, and vice-versa).
  const currentPeriodKind = useMemo(() => classifyPeriod(currentPackage), [currentPackage]);
  const alternativePackage = useMemo(() => {
    if (!currentPackage || packages.length < 2) return null;
    const alt = packages.find(p =>
      p.identifier !== currentPackage.identifier
      && classifyPeriod(p) !== currentPeriodKind
      && classifyPeriod(p) !== 'unknown'
    );
    return alt || null;
  }, [packages, currentPackage, currentPeriodKind]);

  const altPeriodKind = alternativePackage ? classifyPeriod(alternativePackage) : null;
  const altPeriodLabel = altPeriodKind === 'annual'
    ? t('sub_manage.period_yearly', { defaultValue: 'anno' })
    : altPeriodKind === 'monthly'
    ? t('sub_manage.period_monthly', { defaultValue: 'mese' })
    : altPeriodKind === 'weekly'
    ? t('sub_manage.period_weekly', { defaultValue: 'settimana' })
    : '';

  // Pending plan change detection now uses the effective snapshot.
  const pendingProductId = effectiveAutoRenewProductId;
  const pendingPackage = useMemo(() => {
    if (!pendingProductId) return null;
    return packages.find(p => p.product_id === pendingProductId) || null;
  }, [pendingProductId, packages]);

  const expiresAt = effectiveExpiresAt;
  const now = new Date();
  const isActive = isPremium && (!expiresAt || expiresAt > now);
  const willRenew = effectiveWillRenew;

  const dateFmt = new Intl.DateTimeFormat(i18n.language || 'it', { day: 'numeric', month: 'long', year: 'numeric' });

  const onManage = async () => {
    let url = manageUrl;
    if (!url) url = await getManagementURL();
    if (!url && Platform.OS === 'ios') url = 'https://apps.apple.com/account/subscriptions';
    if (!url) {
      Alert.alert(t('sub_manage.no_url_title', { defaultValue: 'Non disponibile' }),
        t('sub_manage.no_url_body', { defaultValue: 'Apri le impostazioni del tuo Apple ID per gestire l\'abbonamento.' }));
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(t('common.retry'));
    }
  };

  const onSwitchPlan = async () => {
    if (!alternativePackage || busy) return;
    // Copy PRE-purchase: NEUTRAL wording. On Apple StoreKit the timing of
    // a plan change depends on the Subscription Group *ranking* configured
    // in App Store Connect, NOT on the "monthly vs annual" direction:
    //   • higher rank → upgrade, effective immediately (with proration)
    //   • same rank, different duration → crossgrade, effective at next renewal
    //   • lower rank → downgrade, effective at next renewal
    // The RC SDK does not expose the group ranking, so we cannot promise a
    // specific timing up-front. We describe the operation neutrally and then
    // report the REAL outcome by re-reading `/subscription/status` after the
    // purchase (Apple + our RC webhook are source of truth).
    const msg = t('sub_manage.switch_confirm_body', {
      defaultValue: 'Vuoi passare al piano {{plan}} a {{price}} / {{period}}? La tempistica esatta del cambio (immediata o al prossimo rinnovo) sarà stabilita dall\'App Store e confermata subito dopo.',
      plan: altPeriodLabel,
      price: alternativePackage.price_string,
      period: altPeriodLabel,
    });
    Alert.alert(
      t('sub_manage.switch_confirm_title', { defaultValue: 'Cambia piano' }),
      msg,
      [
        { text: t('common.cancel', { defaultValue: 'Annulla' }), style: 'cancel' },
        {
          text: t('sub_manage.switch_confirm_cta', { defaultValue: 'Cambia piano' }),
          onPress: async () => {
            setBusy(true);
            try {
              // StoreKit / RevenueCat handles the switch natively when both
              // products are in the SAME Apple Subscription Group. We do NOT
              // create a parallel subscription. Apple is source of truth for
              // effective date, proration and billing.
              const res = await purchase(alternativePackage);
              if (res.status === 'purchased') {
                // RC CustomerInfo is now the authoritative post-switch view.
                // Read it ONCE and reuse the value: we both update local
                // state (for the UI) and inspect it (for the toast copy).
                const targetPid = alternativePackage.product_id;
                const freshSnap = await getActiveSubscriptionSnapshot();
                setRcSnapshot(freshSnap);
                if (freshSnap?.managementURL) setManageUrl(freshSnap.managementURL);
                // Keep backend in sync too (feature-gating relies on it).
                await refresh();

                let appliedImmediately = !!(targetPid && freshSnap?.productIdentifier === targetPid);
                let scheduled =
                  !appliedImmediately
                  && !!(targetPid && freshSnap?.autoRenewingProductId === targetPid);
                if (!freshSnap) {
                  // Web/Expo Go / DEV — fall back to the backend snapshot.
                  try {
                    const fresh = await HomeTPM.subscriptionStatus();
                    appliedImmediately = !!(targetPid && fresh?.product_id === targetPid);
                    scheduled = !appliedImmediately
                      && !!(targetPid && fresh?.auto_renew_product_id === targetPid);
                  } catch { /* neutral success message */ }
                }
                Alert.alert(
                  t('sub_manage.switch_success_title', { defaultValue: 'Piano aggiornato' }),
                  appliedImmediately
                    ? t('sub_manage.switch_success_immediate', { defaultValue: 'Il nuovo piano è attivo da subito.' })
                    : scheduled
                    ? t('sub_manage.switch_success_scheduled', { defaultValue: 'Il cambio è stato programmato: sarà effettivo al prossimo rinnovo.' })
                    : t('sub_manage.switch_success_generic', { defaultValue: 'Operazione confermata. Lo stato dell\'abbonamento sarà aggiornato a breve.' }),
                );
              } else if (res.status === 'cancelled') {
                // silent — user backed out of the store sheet
              } else if (res.status === 'error') {
                Alert.alert(t('sub_manage.restore_error_title', { defaultValue: 'Errore' }), res.message || t('common.retry'));
              }
            } catch (e: any) {
              Alert.alert(t('common.retry'), String(e?.message || e));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  const onRestore = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await restore();
      // The context already calls rc-sync + refresh() after a successful
      // restore, so `isPremium` and every gated feature refresh immediately.
      // We still trigger one more refresh here to close the modal race —
      // and ALWAYS re-read the RC snapshot which is the source of truth
      // for the plan card on this screen.
      await refreshRcSnapshot();
      await refresh();
      if (r.status === 'restored') {
        // RC's `restorePurchases` always returns 'restored' after
        // refreshing CustomerInfo — even when no active subscription is
        // linked to this Apple ID. Distinguish real restores from the
        // "nothing to restore" case by inspecting the entitlements list
        // returned by the SDK (source of truth on the device).
        if (r.entitlements.length === 0) {
          Alert.alert(
            t('sub_manage.restore_none_title', { defaultValue: 'Nessun acquisto trovato' }),
            t('sub_manage.restore_none_body', { defaultValue: 'Non sono stati trovati acquisti attivi con questo Apple ID.' }),
          );
        } else {
          Alert.alert(
            t('sub_manage.restore_success_title', { defaultValue: 'Acquisto ripristinato' }),
            t('sub_manage.restore_success_body', { defaultValue: 'Premium è ora attivo su questo dispositivo.' }),
          );
        }
      } else if (r.status === 'error') {
        Alert.alert(t('sub_manage.restore_error_title', { defaultValue: 'Errore' }),
          r.message || t('common.retry'));
      }
    } catch (e: any) {
      Alert.alert(t('common.retry'), String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const statusColor = isActive ? colors.success : colors.onSurfaceTertiary;
  const statusLabel = isActive
    ? t('sub_manage.status_active', { defaultValue: 'Attivo' })
    : (isPremium
        ? t('sub_manage.status_expired', { defaultValue: 'Scaduto' })
        : t('sub_manage.status_free', { defaultValue: 'Piano gratuito' }));

  // Localised period label. `PricedPackage.period` is an ENUM
  // ('MONTHLY'|'ANNUAL'|'WEEKLY'|'LIFETIME'|'UNKNOWN') derived from RC
  // package type, so we can bucket cleanly without heuristics.
  const periodLabel = (() => {
    if (!currentPackage) return '';
    const raw = String(currentPackage.period || '').toUpperCase();
    if (raw === 'MONTHLY') return t('sub_manage.period_monthly', { defaultValue: 'mese' });
    if (raw === 'ANNUAL')  return t('sub_manage.period_yearly',  { defaultValue: 'anno' });
    if (raw === 'WEEKLY')  return t('sub_manage.period_weekly',  { defaultValue: 'settimana' });
    return currentPackage.period || '';
  })();

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Stack.Screen options={{
        title: t('sub_manage.title', { defaultValue: 'Gestisci abbonamento' }),
        headerShown: true,
        headerBackTitle: t('common.back', { defaultValue: 'Indietro' }),
      }} />
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }} />
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Plan card */}
        <View style={[styles.card, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={[styles.iconBubble, { backgroundColor: isActive ? colors.brandPrimary + '20' : colors.borderStrong + '20' }]}>
              <Ionicons name={isActive ? 'star' : 'star-outline'} size={22} color={isActive ? colors.brandPrimary : colors.onSurfaceTertiary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[{ fontSize: 11, fontWeight: "500" }, { color: colors.onSurfaceTertiary, letterSpacing: 0.4, textTransform: 'uppercase' }]}>
                {t('sub_manage.current_plan', { defaultValue: 'Piano attuale' })}
              </Text>
              <Text style={[{ fontSize: 20, fontWeight: "700" }, { color: colors.onSurface, marginTop: 2 }]}>
                {tier === 'premium' ? 'HomeTPM Pro'
                  : tier === 'family' ? 'HomeTPM Family'
                  : tier === 'business' ? 'HomeTPM Business'
                  : t('sub_manage.free_plan', { defaultValue: 'Free' })}
              </Text>
            </View>
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: statusColor + '20' }}>
              <Text style={{ color: statusColor, fontWeight: '700', fontSize: 12 }}>{statusLabel}</Text>
            </View>
          </View>

          {isActive && currentPackage && (
            <>
              <View style={styles.divider} />
              <View style={styles.row}>
                <Text style={{ color: colors.onSurfaceSecondary }}>
                  {t('sub_manage.price', { defaultValue: 'Prezzo' })}
                </Text>
                <Text style={{ color: colors.onSurface, fontWeight: '600' }}>
                  {currentPackage.price_string} / {periodLabel}
                </Text>
              </View>
              {expiresAt && (
                <View style={styles.row}>
                  <Text style={{ color: colors.onSurfaceSecondary }}>
                    {willRenew
                      ? t('sub_manage.next_renewal', { defaultValue: 'Prossimo rinnovo' })
                      : t('sub_manage.expires_on', { defaultValue: 'Scade il' })}
                  </Text>
                  <Text style={{ color: colors.onSurface, fontWeight: '600' }}>{dateFmt.format(expiresAt)}</Text>
                </View>
              )}
              {!willRenew && expiresAt && (
                <Text style={{ color: colors.warning || colors.onSurfaceTertiary, fontSize: 12, marginTop: spacing.sm }}>
                  {t('sub_manage.renewal_cancelled', { defaultValue: 'Il rinnovo automatico è disattivato. L\'accesso Premium resta fino alla data di scadenza.' })}
                </Text>
              )}
              {/* Pending plan change (Apple schedules downgrades at next
                  renewal). Reads renewalInfo/autoRenewProductId from the
                  live RevenueCat CustomerInfo (with backend fallback for
                  web/DEV). */}
              {pendingPackage && expiresAt && (
                <View style={[styles.pendingBox, { backgroundColor: colors.brandPrimary + '18', borderColor: colors.brandPrimary + '44' }]}>
                  <Ionicons name="time-outline" size={14} color={colors.brandPrimary} />
                  <Text style={[styles.pendingText, { color: colors.onSurface }]}>
                    {t('sub_manage.pending_switch', {
                      defaultValue: '{{plan}} dal {{date}}',
                      plan: classifyPeriod(pendingPackage) === 'annual'
                        ? t('sub_manage.plan_annual', { defaultValue: 'Piano annuale' })
                        : classifyPeriod(pendingPackage) === 'monthly'
                        ? t('sub_manage.plan_monthly', { defaultValue: 'Piano mensile' })
                        : pendingPackage.price_string,
                      date: dateFmt.format(expiresAt),
                    })}
                  </Text>
                </View>
              )}
            </>
          )}
        </View>

        {/* Cambia piano — offered only when a valid alternative exists in the
            SAME subscription group (RC's current offering). This works via
            StoreKit's native upgrade/downgrade flow; we never simulate the
            switch server-side. */}
        {isActive && alternativePackage && !pendingPackage && (
          <Pressable
            testID="sub-switch-btn"
            onPress={onSwitchPlan}
            disabled={busy}
            style={({ pressed }) => [styles.actionBtn, {
              backgroundColor: colors.surfaceSecondary,
              borderWidth: 1,
              borderColor: colors.brandPrimary,
              opacity: (pressed || busy) ? 0.7 : 1,
            }]}
          >
            <Ionicons name="swap-horizontal" size={18} color={colors.brandPrimary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.onSurface, fontWeight: '700', fontSize: 15 }}>
                {altPeriodKind === 'annual'
                  ? t('sub_manage.switch_to_annual', { defaultValue: 'Passa al piano annuale' })
                  : altPeriodKind === 'monthly'
                  ? t('sub_manage.switch_to_monthly', { defaultValue: 'Passa al piano mensile' })
                  : t('sub_manage.switch_to_alt', { defaultValue: 'Cambia piano' })}
              </Text>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                {alternativePackage.price_string} / {altPeriodLabel}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.onSurfaceTertiary} />
          </Pressable>
        )}

        {/* Actions —  We honestly label the primary CTA "Cancel subscription"
            when a renewal is active, because Apple's iOS design REQUIRES the
            cancel action to happen in the App Store subscriptions page. This
            button opens exactly that page (via RevenueCat's managementURL,
            which points at the correct product for the current Apple ID). */}
        <Pressable
          testID="sub-manage-btn"
          onPress={onManage}
          style={({ pressed }) => [styles.actionBtn, {
            // Destructive tint for the Cancel CTA. `colors.danger` isn't
            // declared on the theme type — use a stable red literal that
            // reads well on both light and dark surfaces.
            backgroundColor: isActive && willRenew ? '#DC2626' : colors.brandPrimary,
            opacity: pressed ? 0.85 : 1,
          }]}
        >
          <Ionicons
            name={isActive && willRenew ? 'close-circle-outline' : 'open-outline'}
            size={18}
            color={colors.onBrandPrimary}
          />
          <Text style={{ color: colors.onBrandPrimary, fontWeight: '700', fontSize: 15 }}>
            {isActive && willRenew
              ? t('sub_manage.cancel_cta', { defaultValue: 'Annulla abbonamento' })
              : t('sub_manage.manage_cta', { defaultValue: 'Gestisci abbonamento' })}
          </Text>
        </Pressable>
        <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, textAlign: 'center', marginTop: -spacing.sm, marginBottom: spacing.md }}>
          {isActive && willRenew
            ? t('sub_manage.cancel_hint', {
                defaultValue: 'Apple gestisce le cancellazioni: verrai portato alla pagina abbonamenti del tuo Apple ID, dove potrai anche cambiare piano.',
              })
            : (Platform.OS === 'ios'
                ? t('sub_manage.manage_hint_ios', { defaultValue: 'Apre le impostazioni Apple per cancellare o cambiare piano.' })
                : t('sub_manage.manage_hint_generic', { defaultValue: 'Apre la gestione abbonamento nativa.' }))}
        </Text>

        <Pressable
          testID="sub-restore-btn"
          onPress={onRestore}
          disabled={busy}
          style={({ pressed }) => [styles.actionBtn, {
            backgroundColor: colors.surfaceSecondary,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            opacity: pressed || busy ? 0.85 : 1,
          }]}
        >
          {busy ? <ActivityIndicator size="small" color={colors.brandPrimary} /> : (
            <>
              <Ionicons name="refresh-outline" size={18} color={colors.brandPrimary} />
              <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 15 }}>
                {t('sub_manage.restore_cta', { defaultValue: 'Ripristina acquisti' })}
              </Text>
            </>
          )}
        </Pressable>

        {/* Free-tier upsell */}
        {!isPremium && (
          <Pressable
            onPress={() => router.push('/premium')}
            style={{ marginTop: spacing.lg, alignItems: 'center', padding: spacing.md }}
          >
            <Text style={{ color: colors.brandPrimary, fontWeight: '700', fontSize: 14 }}>
              {t('sub_manage.upgrade_cta', { defaultValue: 'Scopri HomeTPM Pro →' })}
            </Text>
          </Pressable>
        )}

        {/* Apple 3.1.2(c) — Privacy Policy + EULA links required on the
            subscription management screen as well as the paywall. */}
        <LegalLinksRow />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: { padding: spacing.lg, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  iconBubble: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: '#00000020', marginVertical: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 14, borderRadius: radius.pill,
    marginBottom: spacing.md,
  },
  pendingBox: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  pendingText: { fontSize: 12, fontWeight: '600' },
});

// ---------------------------------------------------------------------
// classifyPeriod — Best-effort period bucket from a RevenueCat package.
// `PricedPackage.period` is an ENUM derived from RC packageType at
// `normalisePackage` time — we accept unknown shapes too for safety.
// Returns 'unknown' when we can't tell — the UI then hides the switch CTA.
// ---------------------------------------------------------------------
function classifyPeriod(pkg: any): 'monthly' | 'annual' | 'weekly' | 'unknown' {
  if (!pkg) return 'unknown';
  const raw = String(pkg.period || pkg.identifier || '').toLowerCase();
  if (raw.includes('annual') || raw.includes('year') || raw.includes('p1y')) return 'annual';
  if (raw.includes('month') || raw.includes('p1m')) return 'monthly';
  if (raw.includes('week') || raw.includes('p1w')) return 'weekly';
  return 'unknown';
}
