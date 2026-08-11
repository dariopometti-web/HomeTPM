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
import { useTheme } from '@/src/theme-context';
import { spacing, radius } from '@/src/theme';

export default function SubscriptionManageScreen() {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const {
    status, tier, isPremium, packages, loadPackages, restore, refresh,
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
      <Stack.Screen options={{ title: t('sub_manage.title', { defaultValue: 'Gestisci abbonamento' }) }} />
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
            </>
          )}
        </View>

        {/* Actions —  We honestly label the primary CTA "Cancel subscription"
            when a renewal is active, because Apple's iOS design REQUIRES the
            cancel action to happen in the App Store subscriptions page. This
            button opens exactly that page (via RevenueCat's managementURL,
            which points at the correct product for the current Apple ID). */}
        <Pressable
          testID="sub-manage-btn"
          onPress={onManage}
          style={({ pressed }) => [styles.actionBtn, {
            backgroundColor: isActive && willRenew ? colors.danger || '#DC2626' : colors.brandPrimary,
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
});
