/**
 * Subscription management page — FASE 6.3
 *
 * Shows: current plan, active/expired status, next renewal date, price/period,
 * "Manage subscription" (opens native Apple/Google management URL) and
 * "Restore purchases" (real RevenueCat restore).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';

import { useSubscription } from '@/src/subscription-context';
import { getManagementURL } from '@/src/billing/revenuecat';
import { HomeTPM } from '@/src/api';
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';

export default function SubscriptionManageScreen() {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const {
    status, tier, isPremium, packages, loadPackages, restore, refresh, purchase,
  } = useSubscription();

  const [busy, setBusy] = useState(false);
  const [manageUrl, setManageUrl] = useState<string | null>(null);

  useEffect(() => {
    refresh();
    if (packages.length === 0) loadPackages();
    getManagementURL().then(setManageUrl);
  }, [refresh, loadPackages, packages.length]);

  const currentPackage = useMemo(() => {
    // Best-effort match by product identifier or period type.
    if (!status?.product_id) return packages[0];
    return packages.find(p => p.product_id === status.product_id) || packages[0];
  }, [packages, status?.product_id]);

  // Sibling package = the OTHER plan in the same subscription group (monthly
  // when currently on annual, and vice-versa). Apple's rule: both products
  // MUST be in the same Subscription Group for `purchasePackage()` to be
  // treated as an upgrade/downgrade rather than a parallel subscription.
  // We rely on RevenueCat's `identifier` heuristic — packages returned in
  // the same offering ARE always in the same subscription group at the App
  // Store Connect / RC configuration level.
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

  // "Pending plan change" detection.
  // When the user schedules a downgrade (annual → monthly) Apple keeps the
  // current subscription active until its expiry and provides — via
  // CustomerInfo.subscriptions.<pid>.willRenew=false PLUS
  // .autoRenewProductId pointing at the NEXT product — the pending change.
  // We surface it here so users see "Piano X dal DD MMM YYYY".
  const pendingProductId = status?.auto_renew_product_id && status.auto_renew_product_id !== status.product_id
    ? status.auto_renew_product_id
    : null;
  const pendingPackage = useMemo(() => {
    if (!pendingProductId) return null;
    return packages.find(p => p.product_id === pendingProductId) || null;
  }, [pendingProductId, packages]);

  const expiresAt = status?.expires_at ? new Date(status.expires_at) : null;
  const now = new Date();
  const isActive = isPremium && (!expiresAt || expiresAt > now);
  const willRenew = !!status?.will_renew;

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
                // Read the FRESH status directly from backend to determine
                // whether the switch was applied immediately or scheduled.
                await refresh();
                const targetPid = alternativePackage.product_id;
                let appliedImmediately = false;
                let scheduled = false;
                try {
                  const fresh = await HomeTPM.subscriptionStatus();
                  // Immediate = the active product_id is NOW the target.
                  appliedImmediately = !!(targetPid && fresh?.product_id === targetPid);
                  // Scheduled = current product hasn't changed yet, but the
                  // next-renewal product does match the target.
                  scheduled = !appliedImmediately
                    && !!(targetPid && fresh?.auto_renew_product_id === targetPid);
                } catch { /* fall through — show a neutral success */ }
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
      // We still trigger one more refresh here to close the modal race.
      await refresh();
      if (r.status === 'restored') {
        Alert.alert(
          t('sub_manage.restore_success_title', { defaultValue: 'Acquisto ripristinato' }),
          t('sub_manage.restore_success_body', { defaultValue: 'Premium è ora attivo su questo dispositivo.' }),
        );
      } else if (r.status === 'no_purchases') {
        Alert.alert(
          t('sub_manage.restore_none_title', { defaultValue: 'Nessun acquisto trovato' }),
          t('sub_manage.restore_none_body', { defaultValue: 'Non sono stati trovati acquisti attivi con questo Apple ID.' }),
        );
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

  // Localised period label (RevenueCat's `period_label` isn't always set).
  const periodLabel = (() => {
    if (!currentPackage) return '';
    const raw = (currentPackage.period_label || currentPackage.period || '').toString().toLowerCase();
    if (['monthly', 'p1m', 'month'].some(x => raw.includes(x))) {
      return t('sub_manage.period_monthly', { defaultValue: 'mese' });
    }
    if (['annual', 'yearly', 'p1y', 'year'].some(x => raw.includes(x))) {
      return t('sub_manage.period_yearly', { defaultValue: 'anno' });
    }
    if (['weekly', 'p1w', 'week'].some(x => raw.includes(x))) {
      return t('sub_manage.period_weekly', { defaultValue: 'settimana' });
    }
    return currentPackage.period_label || currentPackage.period || '';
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
                  live CustomerInfo via `/subscription/status`. */}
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
// RC exposes `period_label` or `period` (e.g. "P1M", "P1Y", "MONTHLY"),
// so we accept both spellings without hard-coding the exact identifier.
// Returns 'unknown' when we can't tell — the UI then hides the switch CTA.
// ---------------------------------------------------------------------
function classifyPeriod(pkg: any): 'monthly' | 'annual' | 'weekly' | 'unknown' {
  if (!pkg) return 'unknown';
  const raw = String(pkg.period_label || pkg.period || pkg.identifier || '').toLowerCase();
  if (raw.includes('annual') || raw.includes('year') || raw.includes('p1y')) return 'annual';
  if (raw.includes('month') || raw.includes('p1m')) return 'monthly';
  if (raw.includes('week') || raw.includes('p1w')) return 'weekly';
  return 'unknown';
}
