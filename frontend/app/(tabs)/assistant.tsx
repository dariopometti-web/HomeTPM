import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { View, Text, StyleSheet, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform, Alert, FlatList, ScrollView } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useSubscription } from '@/src/subscription-context';
import { HomeTPM, AiChatMsg } from '@/src/api';

// ChatGPT-style AI Assistant page. Conversation is persisted server-side
// (session_id) so switching tabs or reloading the app resumes seamlessly.
export default function AssistantScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const { isPremium, loading: subLoading } = useSubscription();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const listRef = useRef<any>(null);
  const insets = useSafeAreaInsets();
  // Composer + bottom tab bar leave a fixed footprint at the bottom of
  // the screen; we mirror that in paddingBottom on the scrollable areas
  // so the last suggestion / message is never covered.
  // Tab bar height: ~49 (iOS) or 56 (Android). SafeArea handled by tabs.
  const composerH = 68;
  const bottomChrome = composerH + (Platform.OS === 'ios' ? 49 : 56) + insets.bottom + spacing.md;

  const bootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const h = await HomeTPM.aiChatHistory();
      setSessionId(h.session_id);
      setMessages(h.messages);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { bootstrap(); }, [bootstrap]);

  useEffect(() => {
    if (messages.length > 0 && listRef.current?.scrollToEnd) {
      setTimeout(() => listRef.current?.scrollToEnd?.({ animated: true }), 80);
    }
  }, [messages.length]);

  const send = async () => {
    const msg = input.trim();
    if (!msg || sending) return;
    Haptics.selectionAsync();
    // Optimistic append user bubble
    const now = new Date().toISOString();
    const tempUser: AiChatMsg = { id: `tmp-${Date.now()}`, session_id: sessionId || '', role: 'user', content: msg, created_at: now };
    setMessages(prev => [...prev, tempUser]);
    setInput('');
    setSending(true);
    try {
      const resp = await HomeTPM.aiChat(msg, sessionId ?? undefined, i18n.language);
      if (!sessionId) setSessionId(resp.session_id);
      setMessages(prev => [...prev, {
        id: `ai-${Date.now()}`,
        session_id: resp.session_id,
        role: 'assistant',
        content: resp.reply,
        created_at: new Date().toISOString(),
      }]);
    } catch (e: any) {
      const detail = e?.response?.data?.detail || 'chat_error';
      if (detail === 'budget_exhausted') {
        Alert.alert(t('assistant.budget_title'), t('assistant.budget_body'));
      } else {
        Alert.alert(t('common.retry'), t('assistant.error'));
      }
      // Revert: remove optimistic user message so user can retry
      setMessages(prev => prev.filter(m => m.id !== tempUser.id));
      setInput(msg);
    } finally { setSending(false); }
  };

  const newSession = async () => {
    Haptics.selectionAsync();
    const perform = async () => {
      try {
        const r = await HomeTPM.aiChatNewSession();
        setSessionId(r.session_id);
        setMessages([]);
      } catch { /* ignore */ }
    };
    // Only prompt for confirmation if there's a live conversation to lose.
    if (messages.length > 0) {
      Alert.alert(
        t('assistant.new_chat_confirm_title', { defaultValue: 'Nuova chat' }),
        t('assistant.new_chat_confirm_body', {
          defaultValue: 'Iniziare una nuova conversazione? La cronologia precedente resta salvata.',
        }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('assistant.new_chat_confirm_ok', { defaultValue: 'Nuova chat' }), onPress: perform },
        ],
      );
    } else {
      perform();
    }
  };

  const SUGGESTIONS = [
    t('assistant.suggest_weather'),
    t('assistant.suggest_overdue'),
    t('assistant.suggest_energy'),
    t('assistant.suggest_mold'),
  ];

  const router = useRouter();

  // Paywall — Assistant is a Premium-only feature.
  if (!subLoading && !isPremium) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.surface }} testID="assistant-paywall">
        <SafeAreaView edges={['top']}>
          <View style={styles.header}>
            <View style={[styles.headerIcon, { backgroundColor: colors.brandPrimary + '22' }]}>
              <Ionicons name="sparkles" size={20} color={colors.brandPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.h1, { color: colors.onSurface }]}>{t('tabs.assistant')}</Text>
              <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{t('assistant.tagline')}</Text>
            </View>
          </View>
        </SafeAreaView>
        <View style={{ flex: 1, padding: spacing.xl, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.heroIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
            <Ionicons name="lock-closed" size={44} color={colors.brandPrimary} />
          </View>
          <Text style={[styles.emptyTitle, { color: colors.onSurface }]}>{t('assistant.paywall_title')}</Text>
          <Text style={[styles.emptyBody, { color: colors.onSurfaceTertiary }]}>{t('assistant.paywall_body')}</Text>
          <Pressable
            testID="unlock-premium-btn"
            onPress={() => { Haptics.selectionAsync(); router.push('/premium'); }}
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
              paddingVertical: 14, paddingHorizontal: spacing.xl,
              borderRadius: 999, backgroundColor: colors.brandPrimary,
              marginTop: spacing.xl,
            }}
          >
            <Ionicons name="sparkles" size={18} color={colors.onBrandPrimary} />
            <Text style={{ color: colors.onBrandPrimary, fontWeight: '800', fontSize: 15, marginLeft: 8 }}>
              {t('assistant.unlock_cta')}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }} testID="assistant-screen">
      <SafeAreaView edges={['top']}>
        <View style={styles.header}>
          <View style={[styles.headerIcon, { backgroundColor: colors.brandPrimary + '22' }]}>
            <Ionicons name="sparkles" size={20} color={colors.brandPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.h1, { color: colors.onSurface }]}>{t('tabs.assistant')}</Text>
            <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12 }}>{t('assistant.tagline')}</Text>
          </View>
          <Pressable
            testID="assistant-new-chat"
            onPress={newSession}
            accessibilityRole="button"
            accessibilityLabel={t('assistant.new_chat_a11y_label', { defaultValue: 'Nuova chat' })}
            accessibilityHint={t('assistant.new_chat_a11y_hint', { defaultValue: 'Inizia una nuova conversazione con l\'assistente' })}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary }]}
          >
            <Ionicons name="create-outline" size={20} color={colors.onSurface} />
          </Pressable>
        </View>
      </SafeAreaView>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + 64 : 0}
      >
        <View style={{ flex: 1, paddingHorizontal: spacing.md }}>
          {loading ? (
            <View style={styles.center}><ActivityIndicator color={colors.brandPrimary} /></View>
          ) : messages.length === 0 ? (
            // Empty state IS scrollable: on shorter phones the suggestion
            // grid + hero would otherwise overflow behind the composer.
            <ScrollView
              testID="assistant-empty-scroll"
              contentContainerStyle={[styles.emptyState, { paddingBottom: bottomChrome }]}
              showsVerticalScrollIndicator={false}
            >
              <View style={[styles.heroIcon, { backgroundColor: colors.brandPrimary + '18' }]}>
                <Ionicons name="sparkles" size={44} color={colors.brandPrimary} />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.onSurface }]}>{t('assistant.empty_title')}</Text>
              <Text style={[styles.emptyBody, { color: colors.onSurfaceTertiary }]}>{t('assistant.empty_body')}</Text>
              <View style={styles.suggestionGrid}>
                {SUGGESTIONS.map((s, i) => (
                  <Pressable
                    key={i}
                    testID={`suggest-${i}`}
                    onPress={() => setInput(s)}
                    style={[styles.suggestion, { backgroundColor: colors.surfaceSecondary }]}
                  >
                    <Text style={{ color: colors.onSurface, fontSize: 13, fontWeight: '500' }}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          ) : (
            <FlatList
              ref={listRef}
              testID="chat-list"
              data={messages}
              keyExtractor={(m) => m.id}
              // Reserve space so the last message clears the sticky composer.
              contentContainerStyle={{ paddingVertical: spacing.md, paddingBottom: bottomChrome }}
              onContentSizeChange={() => listRef.current?.scrollToEnd?.({ animated: true })}
              renderItem={({ item }) => (
                <View style={[styles.msgRow, item.role === 'user' ? styles.rowRight : styles.rowLeft]}>
                  <View
                    style={[
                      styles.bubble,
                      item.role === 'user'
                        ? { backgroundColor: colors.brandPrimary, borderBottomRightRadius: 6 }
                        : { backgroundColor: colors.surfaceSecondary, borderBottomLeftRadius: 6 },
                    ]}
                  >
                    <Text
                      selectable
                      style={{
                        color: item.role === 'user' ? colors.onBrandPrimary : colors.onSurface,
                        fontSize: 15,
                        lineHeight: 21,
                      }}
                    >
                      {item.content}
                    </Text>
                  </View>
                </View>
              )}
              ListFooterComponent={sending ? (
                <View style={[styles.msgRow, styles.rowLeft]}>
                  <View style={[styles.bubble, { backgroundColor: colors.surfaceSecondary }]}>
                    <ActivityIndicator color={colors.brandPrimary} size="small" />
                  </View>
                </View>
              ) : null}
            />
          )}
        </View>

        {/* Input dock — sticky over the tab bar, respects safe-area
            bottom on notch-less devices. */}
        <View style={[styles.inputDock, {
          backgroundColor: colors.surface,
          borderTopColor: colors.surfaceTertiary,
          paddingBottom: spacing.sm + Math.max(0, insets.bottom - spacing.sm),
        }]}>
          <View style={[styles.inputWrap, { backgroundColor: colors.surfaceSecondary }]}>
            <TextInput
              testID="chat-input"
              value={input}
              onChangeText={setInput}
              placeholder={t('assistant.input_placeholder')}
              placeholderTextColor={colors.onSurfaceTertiary}
              multiline
              maxLength={800}
              style={[styles.input, { color: colors.onSurface }]}
              editable={!sending}
            />
            <Pressable
              testID="send-btn"
              disabled={!input.trim() || sending}
              onPress={send}
              style={[styles.sendBtn, {
                backgroundColor: input.trim() ? colors.brandPrimary : colors.surfaceTertiary,
                opacity: sending ? 0.6 : 1,
              }]}
            >
              {sending ? (
                <ActivityIndicator size="small" color={colors.onBrandPrimary} />
              ) : (
                <Ionicons name="arrow-up" size={20} color={colors.onBrandPrimary} />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xl, paddingVertical: spacing.md },
  headerIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  h1: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', ...elevation.card },
  emptyState: { alignItems: 'center', justifyContent: 'flex-start', paddingHorizontal: spacing.xl, paddingTop: spacing.xxl },
  heroIcon: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  emptyTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, marginBottom: 8, textAlign: 'center' },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: spacing.xl, paddingHorizontal: spacing.md },
  suggestionGrid: { width: '100%', gap: spacing.sm },
  suggestion: { padding: spacing.md, borderRadius: radius.md, ...elevation.card },
  msgRow: { flexDirection: 'row', marginBottom: spacing.md },
  rowLeft: { justifyContent: 'flex-start' },
  rowRight: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '82%', paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.md, ...elevation.card },
  inputDock: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  inputWrap: { flexDirection: 'row', alignItems: 'flex-end', borderRadius: 24, paddingHorizontal: spacing.md, paddingVertical: 6, gap: spacing.sm },
  input: { flex: 1, fontSize: 15, maxHeight: 100, paddingVertical: 8 },
  sendBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', ...elevation.card },
});
