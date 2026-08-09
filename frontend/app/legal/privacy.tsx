import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { spacing } from '@/src/theme';
import { useTheme } from '@/src/theme-context';

// In-app Privacy Policy. The full canonical document is hosted at the URL
// declared in app.json; this screen renders the localised summary Apple/Google
// require to be linked from within the app.
export default function PrivacyPolicyScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const isIT = (i18n.language || 'en').toLowerCase().startsWith('it');

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
        <View style={styles.header}>
          <Pressable testID="legal-close" onPress={() => router.back()} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.onSurface} />
          </Pressable>
          <Text style={[styles.title, { color: colors.onSurface }]}>{t('legal.privacy_title')}</Text>
          <View style={{ width: 26 }} />
        </View>
      </SafeAreaView>

      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 60 }}>
        <Text style={[styles.h1, { color: colors.onSurface }]}>{t('legal.privacy_h')}</Text>
        <Text style={[styles.updated, { color: colors.onSurfaceTertiary }]}>{t('legal.updated', { d: '2026-08-06' })}</Text>

        {isIT ? (
          <>
            <Section c={colors} title="1. Chi siamo" body={
              'HomeTPM ("noi") è un\'applicazione di gestione domestica basata sul metodo Total Productive Maintenance. Titolare del trattamento: HomeTPM Team, contatto: hometpm.app@outlook.com.'
            } />
            <Section c={colors} title="2. Dati che raccogliamo" body={
              '• Posizione approssimata (solo per meteo e qualità dell\'aria)\n' +
              '• Lingua dispositivo\n' +
              '• Dati di gestione casa: stanze, elettrodomestici, marca/modello, task completate\n' +
              '• Preferenze onboarding: profilo casa, ritmo giornaliero, robot, animali\n' +
              '• Stato abbonamento (via RevenueCat)\n' +
              '• Log tecnici essenziali (nessun tracking pubblicitario)'
            } />
            <Section c={colors} title="3. Perché li raccogliamo (base legale)" body={
              '• Esecuzione del contratto (art. 6.1.b GDPR): fornire il servizio.\n' +
              '• Consenso (art. 6.1.a): posizione, foto per AI Vision.\n' +
              '• Legittimo interesse (art. 6.1.f): sicurezza e prevenzione abusi.'
            } />
            <Section c={colors} title="4. Con chi condividiamo" body={
              '• Anthropic (modelli della famiglia Claude, es. Claude Sonnet) — per generare consigli AI, chat e analisi foto. Viene inviato solo il payload della singola richiesta (contesto attività/stanza/elettrodomestico o la foto scattata). I dati inviati NON vengono usati per addestrare modelli.\n' +
              '• RevenueCat — gestione abbonamenti e ricevute.\n' +
              '• Apple/Google — solo per i pagamenti in-app.\n' +
              '• Open-Meteo — coordinate per meteo (non identificabili).\n\n' +
              'Non vendiamo mai i tuoi dati a terzi. Non usiamo advertising.'
            } />
            <Section c={colors} title="5. Dove risiedono i dati" body={
              'Server in UE (Emergent Cloud). AI provider negli USA con clausole contrattuali standard UE.'
            } />
            <Section c={colors} title="6. Per quanto tempo" body={
              'Finché usi l\'app o richiedi la cancellazione. Backup: 30 giorni.'
            } />
            <Section c={colors} title="7. I tuoi diritti (GDPR)" body={
              '• Accesso ai tuoi dati\n' +
              '• Portabilità (export JSON in Impostazioni → "Esporta i miei dati")\n' +
              '• Cancellazione ("Elimina account" in Impostazioni)\n' +
              '• Rettifica, opposizione, limitazione\n' +
              '• Reclamo al Garante Privacy'
            } />
            <Section c={colors} title="8. Minori" body={
              'HomeTPM è pensato per utenti 13+ (16+ in alcuni Paesi UE). Non raccogliamo consapevolmente dati di minori sotto tale età.'
            } />
            <Section c={colors} title="9. Modifiche" body={
              'Ti avviseremo in-app di ogni modifica sostanziale.'
            } />
            <Section c={colors} title="10. Contatti" body={
              'hometpm.app@outlook.com'
            } />
          </>
        ) : (
          <>
            <Section c={colors} title="1. Who we are" body={
              'HomeTPM ("we") is a home management app based on the Total Productive Maintenance method. Data controller: HomeTPM Team, contact: hometpm.app@outlook.com.'
            } />
            <Section c={colors} title="2. Data we collect" body={
              '• Approximate location (only for weather and air quality)\n' +
              '• Device language\n' +
              '• Home management data: rooms, appliances, brand/model, task completions\n' +
              '• Onboarding preferences: house profile, daily pace, robot, pets\n' +
              '• Subscription status (via RevenueCat)\n' +
              '• Essential technical logs (no advertising trackers)'
            } />
            <Section c={colors} title="3. Why we collect it (legal basis)" body={
              '• Contract performance (GDPR art. 6.1.b): to deliver the service.\n' +
              '• Consent (art. 6.1.a): location, photos for AI Vision.\n' +
              '• Legitimate interest (art. 6.1.f): security and abuse prevention.'
            } />
            <Section c={colors} title="4. Who we share it with" body={
              '• Anthropic (Claude family models, e.g. Claude Sonnet) — to generate AI tips, chat and photo analysis. Only the specific request payload is sent (task/room/appliance context, or the captured photo). Data sent is NOT used to train models.\n' +
              '• RevenueCat — subscription and receipt management.\n' +
              '• Apple / Google — for in-app payments only.\n' +
              '• Open-Meteo — coordinates for weather forecasts (non-identifying).\n\n' +
              'We never sell your data to third parties. No advertising.'
            } />
            <Section c={colors} title="5. Where data resides" body={
              'Servers in EU (Emergent Cloud). AI providers in the US under EU Standard Contractual Clauses.'
            } />
            <Section c={colors} title="6. Retention" body={
              'As long as you use the app or until you request deletion. Backups: 30 days.'
            } />
            <Section c={colors} title="7. Your rights (GDPR)" body={
              '• Access to your data\n' +
              '• Portability (JSON export in Settings → "Export my data")\n' +
              '• Deletion ("Delete account" in Settings)\n' +
              '• Rectification, objection, restriction\n' +
              '• Complaint to your local Data Protection Authority'
            } />
            <Section c={colors} title="8. Minors" body={
              'HomeTPM is intended for users 13+ (16+ in some EU countries). We do not knowingly collect data from minors below this age.'
            } />
            <Section c={colors} title="9. Changes" body={
              'We will notify you in-app of any material changes.'
            } />
            <Section c={colors} title="10. Contact" body={
              'hometpm.app@outlook.com'
            } />
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Section({ c, title, body }: { c: any; title: string; body: string }) {
  return (
    <View style={{ marginTop: spacing.lg }}>
      <Text style={[styles.h2, { color: c.onSurface }]}>{title}</Text>
      <Text style={[styles.p, { color: c.onSurfaceSecondary }]}>{body}</Text>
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
