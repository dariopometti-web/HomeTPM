import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

export default function TermsScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const isIT = (i18n.language || 'en').toLowerCase().startsWith('it');

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.header}>
          <Pressable testID="legal-close" onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('legal.terms_title')}</Text>
          <View style={{ width: 26 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 60 }}>
        <Text style={[styles.h1, { color: colors.onSurface }]}>{t('legal.terms_h')}</Text>
        <Text style={[styles.updated, { color: colors.onSurfaceTertiary }]}>{t('legal.updated', { d: '2026-08-06' })}</Text>

        {isIT ? (
          <>
            <S c={colors} t="1. Accettazione" b={
              'Usando HomeFlow accetti questi Termini. Se non li accetti, disinstalla l\'app.'
            } />
            <S c={colors} t="2. Il servizio" b={
              'HomeFlow ti aiuta a organizzare la manutenzione della casa (task, elettrodomestici, consigli AI). Non è un sostituto di tecnici qualificati per riparazioni, sicurezza, salute o emergenze.'
            } />
            <S c={colors} t="3. Account" b={
              'Nella versione attuale HomeFlow è single-user locale. In futuro potrebbero essere introdotti account con condivisione familiare.'
            } />
            <S c={colors} t="4. Abbonamento HomeFlow Premium" b={
              '• I piani sono venduti tramite App Store o Google Play.\n' +
              '• Il rinnovo è automatico salvo cancellazione almeno 24h prima della scadenza.\n' +
              '• I rimborsi sono gestiti da Apple/Google secondo le loro policy.\n' +
              '• Un eventuale periodo di prova gratuito si converte automaticamente in abbonamento a pagamento se non cancelli prima della fine.\n' +
              '• Puoi gestire e cancellare l\'abbonamento in qualsiasi momento dalle impostazioni del tuo account App Store / Google Play.'
            } />
            <S c={colors} t="5. Consigli AI — limitazione di responsabilità" b={
              'I consigli generati dall\'AI sono informativi. HomeFlow non garantisce risultati specifici e non è responsabile di danni derivanti dall\'applicazione dei consigli. Per problemi strutturali, elettrici, idraulici o di gas, rivolgersi a professionisti qualificati.'
            } />
            <S c={colors} t="6. Uso accettabile" b={
              'Non tentare di manomettere, decompilare o abusare del servizio. Non caricare contenuti illegali o di terzi senza permesso.'
            } />
            <S c={colors} t="7. Proprietà intellettuale" b={
              'Il codice, il design e il brand HomeFlow sono di proprietà del titolare. I contenuti che aggiungi (dati casa, foto) restano tuoi.'
            } />
            <S c={colors} t="8. Modifica del servizio" b={
              'Possiamo modificare o interrompere feature. Notificheremo cambi rilevanti in-app.'
            } />
            <S c={colors} t="9. Legge applicabile" b={
              'Legge italiana. Foro competente: Milano (salvo diritti inderogabili del consumatore).'
            } />
            <S c={colors} t="10. Contatti" b={
              'support@homeflow.app'
            } />
          </>
        ) : (
          <>
            <S c={colors} t="1. Acceptance" b={
              'By using HomeFlow you accept these Terms. If you do not accept them, please uninstall the app.'
            } />
            <S c={colors} t="2. The service" b={
              'HomeFlow helps you organise home maintenance (tasks, appliances, AI tips). It is not a substitute for qualified technicians for repairs, safety, health or emergencies.'
            } />
            <S c={colors} t="3. Account" b={
              'HomeFlow is currently single-user local. Family sharing accounts may be introduced in the future.'
            } />
            <S c={colors} t="4. HomeFlow Premium subscription" b={
              '• Plans are sold via App Store or Google Play.\n' +
              '• Auto-renews unless cancelled at least 24h before expiry.\n' +
              '• Refunds are handled by Apple/Google under their policies.\n' +
              '• Any free trial converts automatically to a paid subscription if not cancelled before it ends.\n' +
              '• You can manage or cancel the subscription anytime from your App Store / Google Play account settings.'
            } />
            <S c={colors} t="5. AI tips — disclaimer" b={
              'AI-generated tips are informational. HomeFlow does not guarantee specific outcomes and is not liable for damages arising from applying the tips. For structural, electrical, plumbing or gas issues, consult qualified professionals.'
            } />
            <S c={colors} t="6. Acceptable use" b={
              'Do not tamper with, decompile or abuse the service. Do not upload illegal content or third-party content without permission.'
            } />
            <S c={colors} t="7. Intellectual property" b={
              'Code, design and the HomeFlow brand belong to the owner. Content you add (home data, photos) stays yours.'
            } />
            <S c={colors} t="8. Service changes" b={
              'We may modify or discontinue features. We will notify material changes in-app.'
            } />
            <S c={colors} t="9. Governing law" b={
              'Italian law. Courts of Milan (subject to mandatory consumer rights).'
            } />
            <S c={colors} t="10. Contact" b={
              'support@homeflow.app'
            } />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function S({ c, t, b }: { c: any; t: string; b: string }) {
  return (
    <View style={{ marginTop: spacing.lg }}>
      <Text style={[styles.h2, { color: c.onSurface }]}>{t}</Text>
      <Text style={[styles.p, { color: c.onSurfaceSecondary }]}>{b}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.08)' },
  title: { fontSize: 17, fontWeight: '700' },
  h1: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  updated: { fontSize: 12, marginTop: 4 },
  h2: { fontSize: 15, fontWeight: '700', marginBottom: 6, letterSpacing: -0.2 },
  p: { fontSize: 14, lineHeight: 21 },
});
