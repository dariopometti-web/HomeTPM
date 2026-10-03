import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { View, Text, StyleSheet, TextInput, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform, Alert, FlatList, ScrollView, Modal, Keyboard } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';

import { spacing, radius, elevation } from '@/src/theme';
import { useTheme } from '@/src/theme-context';
import { useSubscription } from '@/src/subscription-context';
import { HomeTPM, AiChatMsg } from '@/src/api';
import { AiQuotaBadge } from '@/src/components/AiQuotaBadge';
import AiMarkdown from '@/src/components/AiMarkdown';
import { syncEntitlementIfNeeded } from '@/src/billing/revenuecat';

// ChatGPT-style AI Assistant page. Conversation is persisted server-side
// (session_id) so switching tabs or reloading the app resumes seamlessly.
export default function AssistantScreen() {
  const { colors } = useTheme();
  const { t, i18n } = useTranslation();
  const { isPremium, loading: subLoading } = useSubscription();
  const router = useRouter();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sessions, setSessions] = useState<{ session_id: string; title: string; message_count: number; created_at: string; updated_at: string }[]>([]);
  const listRef = useRef<any>(null);
  const insets = useSafeAreaInsets();
  // Jun 2026 HARDENING PASS 2 — removed `useBottomTabBarHeight()` use.
  // The previous KAV `keyboardVerticalOffset={tabBarHeight}` overshot
  // the correct padding by `tabBarHeight`, leaving a visible gap above
  // the keyboard on iPhone. The correct offset is 0 (see KAV below).
  const nearBottomRef = useRef(true);
  // Dynamic composer height — Phase 3 (Nov 2026) keyboard fix.
  // The old code hard-coded `composerH = 68`, which was off whenever the
  // input had 2+ lines OR the device had a home-indicator inset. The result
  // was that the last message of the conversation got cut behind the input
  // bar when the keyboard opened on iPhone. We now measure the real composer
  // layout and use that as the FlatList bottom padding.
  const [composerH, setComposerH] = useState(68);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  useEffect(() => {
    // On iOS the home-indicator area (insets.bottom) is covered by the
    // keyboard when it's open, so we must stop adding bottom safe-area
    // padding to the composer while the keyboard is visible — otherwise
    // the composer sits ~34 px above the keyboard with an awkward gap.
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setIsKeyboardOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setIsKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  // Reserve ~16px breathing room above the composer so the last bubble
  // never kisses the input border.
  const bottomChrome = composerH + spacing.md;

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

  // Phase 3 keyboard fix — when the keyboard opens AND the user was reading
  // the tail, auto-scroll so the newly-covered area is re-revealed above
  // the composer. Never hijacks scroll when the user is reading older msgs.
  useEffect(() => {
    if (isKeyboardOpen && nearBottomRef.current && messages.length > 0) {
      setTimeout(() => listRef.current?.scrollToEnd?.({ animated: true }), 50);
    }
  }, [isKeyboardOpen, messages.length]);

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
    // When the user sends, they always want to see their own message +
    // the incoming answer → force the auto-scroll pin back on.
    nearBottomRef.current = true;

    // Inner call factory so we can retry once after an rc-sync heal on 402.
    const doCall = () => HomeTPM.aiChat(msg, sessionId ?? undefined, i18n.language);

    try {
      let resp;
      try {
        resp = await doCall();
      } catch (firstErr: any) {
        // 402 insufficient_tier: the frontend RC SDK says Premium but the
        // backend subscription doc still reports free (webhook lag). Trigger
        // a server-verified rc-sync using the RC app_user_id and retry ONCE.
        // We never bypass the Premium gate — we only self-heal an already
        // authenticated purchase whose reconciliation is still in flight.
        const firstStatus = firstErr?.response?.status;
        if (firstStatus === 402) {
          const healed = await syncEntitlementIfNeeded().catch(() => false);
          if (healed) {
            resp = await doCall();
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }
      if (!sessionId) setSessionId(resp.session_id);
      setMessages(prev => [...prev, {
        id: `ai-${Date.now()}`,
        session_id: resp.session_id,
        role: 'assistant',
        content: resp.reply,
        created_at: new Date().toISOString(),
      }]);
    } catch (e: any) {
      const status = e?.response?.status;
      const raw = e?.response?.data?.detail;
      const detail = typeof raw === 'string' ? raw : (raw?.code || raw?.error || 'chat_error');
      // ORDER MATTERS: match by status first so we don't confuse per-user
      // quota (429) with global provider outage (503). The user never sees
      // any Emergent/provider/USD/HTTP-402 leak.
      if (status === 401) {
        // Session expired — the axios interceptor already tried a refresh; if we
        // still reach here, the user really needs to sign in again.
        Alert.alert(t('auth.session_expired_title', { defaultValue: t('common.retry') }),
                    t('auth.session_expired_body', { defaultValue: t('assistant.error') }));
      } else if (status === 402) {
        // Premium gate. rc-sync retry already failed (or unsupported): send
        // the user to the paywall with a friendly explanation. NEVER leak
        // "insufficient_tier"/provider names.
        Alert.alert(
          t('paywall.title', { defaultValue: t('common.retry') }),
          t('paywall.ai_locked_body', { defaultValue: t('assistant.error') }),
          [
            { text: t('common.cancel', { defaultValue: 'Cancel' }), style: 'cancel' },
            { text: t('paywall.cta', { defaultValue: 'Upgrade' }), onPress: () => router.push('/premium') },
          ],
        );
      } else if (status === 429 && (detail === 'free_quota_exhausted' || detail === 'quota_exceeded' || detail === 'quota')) {
        // FREE-tier monthly quota (10 msgs/month) exhausted. Show the
        // dedicated "10 free responses used" modal with Premium CTA.
        const resetAt = raw?.reset_at;
        const dateStr = resetAt
          ? new Intl.DateTimeFormat(i18n.language || 'en', { day: 'numeric', month: 'long' })
              .format(new Date(resetAt))
          : '';
        Alert.alert(
          t('ai_quota.free_exhausted_title'),
          t('ai_quota.free_exhausted_body', { date: dateStr }),
          [
            { text: t('common.not_now', { defaultValue: 'Not now' }), style: 'cancel' },
            { text: t('paywall.cta', { defaultValue: 'Go Premium' }),
              onPress: () => router.push('/premium') },
          ],
        );
      } else if (status === 429 && detail === 'premium_fair_use_exhausted') {
        // PREMIUM fair-use ceiling hit. Neutral message — do NOT expose the
        // 300 number, do NOT show "Go Premium" (the user IS Premium).
        const resetAt = raw?.reset_at;
        const dateStr = resetAt
          ? new Intl.DateTimeFormat(i18n.language || 'en', { day: 'numeric', month: 'long' })
              .format(new Date(resetAt))
          : '';
        Alert.alert(
          t('ai_quota.fair_use_title'),
          t('ai_quota.fair_use_body', { date: dateStr }),
          [ { text: 'OK', style: 'default' } ],
        );
      } else if (status === 429) {
        // Generic 429 (proxy rate-limit): retry later.
        Alert.alert(t('common.retry'), t('assistant.error_rate_limited', { defaultValue: t('assistant.error') }));
      } else if (status === 503 || detail === 'ai_disabled' || detail === 'ai_temporarily_unavailable') {
        // Global AI unavailability (provider budget out, kill switch, network
        // outage). NEVER leak Emergent/Universal Key/USD/HTTP-402.
        Alert.alert(t('common.retry'), t('ai_quota.temporarily_unavailable'));
      } else if (status === 504 || detail === 'ai_timeout') {
        Alert.alert(t('common.retry'), t('assistant.error_timeout', { defaultValue: t('assistant.error') }));
      } else if (detail === 'ai_rate_limited') {
        Alert.alert(t('common.retry'), t('assistant.error_rate_limited', { defaultValue: t('assistant.error') }));
      } else if (status === 500 || status === 502) {
        // Server / provider / config error. Treat as temporary unavailability.
        Alert.alert(t('common.retry'), t('ai_quota.temporarily_unavailable'));
      } else {
        // True network-layer / unknown failure.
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

  const openHistory = async () => {
    Haptics.selectionAsync();
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const list = await HomeTPM.aiChatSessions(40);
      setSessions(list);
    } catch { /* ignore */ }
    finally { setHistoryLoading(false); }
  };

  const openSession = async (sid: string) => {
    setHistoryOpen(false);
    setLoading(true);
    try {
      const h = await HomeTPM.aiChatHistory(sid);
      setSessionId(h.session_id);
      setMessages(h.messages);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  const deleteSession = (sid: string) => {
    Alert.alert(
      t('assistant.delete_chat_title', { defaultValue: 'Elimina conversazione' }),
      t('assistant.delete_chat_body', { defaultValue: 'La conversazione verrà rimossa in modo permanente.' }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete', { defaultValue: 'Elimina' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await HomeTPM.aiChatDeleteSession(sid);
              setSessions(prev => prev.filter(s => s.session_id !== sid));
              // If we just deleted the currently-open conversation, reset it.
              if (sid === sessionId) { setSessionId(null); setMessages([]); }
            } catch { Alert.alert(t('common.retry')); }
          },
        },
      ],
    );
  };

  const formatDate = (iso: string) => {
    try {
      const d = new Date(iso);
      const now = new Date();
      const sameDay = d.toDateString() === now.toDateString();
      // Use active i18n locale so IT users see 24h + DD/MM formatting.
      if (sameDay) return d.toLocaleTimeString(i18n.language || undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
      return d.toLocaleDateString(i18n.language || undefined, { day: '2-digit', month: 'short' });
    } catch { return ''; }
  };

  const SUGGESTIONS = [
    t('assistant.suggest_weather'),
    t('assistant.suggest_overdue'),
    t('assistant.suggest_energy'),
    t('assistant.suggest_mold'),
  ];

  // Paywall — Assistant is a Premium-only feature.
  // Nov 2026 · 1.1 · Chat is Free with 10 msgs/month; the previous
  // Premium paywall gate has been removed. The gate now lives in the
  // server-side quota check, and 429 responses surface a dedicated modal
  // per policy (`free_quota_exhausted` vs `premium_fair_use_exhausted`).
  if (false) {
    // legacy paywall — kept as dead branch for git-diff clarity, guarded
    // by `false` so tree-shaking removes it.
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
            testID="assistant-history"
            onPress={openHistory}
            accessibilityRole="button"
            accessibilityLabel={t('assistant.history_a11y_label', { defaultValue: 'Cronologia chat' })}
            accessibilityHint={t('assistant.history_a11y_hint', { defaultValue: 'Apri le conversazioni precedenti' })}
            style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary, marginRight: 8 }]}
          >
            <Ionicons name="time-outline" size={20} color={colors.onSurface} />
          </Pressable>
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
        // Jun 2026 — HARDENING PASS 2 keyboard fix (TestFlight 161 report).
        // Previous value `tabBarHeight` left a ~84–118px vertical gap
        // between the composer and the top of the keyboard on iPhone,
        // because RN's padding formula is:
        //   padding = (viewBottomY) - (keyboardY - keyboardVerticalOffset)
        // When the tab bar sits BELOW the Tab.Screen in normal flow,
        // viewBottomY is already `screenHeight - tabBarHeight`, so RN
        // naturally produces the exact padding needed to land the
        // composer flush on top of the keyboard — any extra offset just
        // overshoots. The correct value is therefore 0 on iOS. On
        // Android we keep 0 for `behavior="height"` where KAV adjusts
        // the frame itself.
        keyboardVerticalOffset={0}
      >
        <View style={{ flex: 1, paddingHorizontal: spacing.md }}>
          {/* AI Quota indicator (Sept 2026) — discreet monthly usage
              badge. Shown only for authenticated users. Silently hidden
              on error. */}
          {/* 1.1: badge auto-hides for Premium via `visible=false`; show
              for everyone else (Free with X/10 counter). */}
          <AiQuotaBadge />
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
              // Only auto-scroll if the user is already reading the tail —
              // avoids hijacking scroll when they're reviewing older msgs.
              onContentSizeChange={() => {
                if (nearBottomRef.current) {
                  listRef.current?.scrollToEnd?.({ animated: true });
                }
              }}
              onScroll={(e) => {
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                // Consider "near bottom" if within ~120px of the tail.
                const distanceFromEnd = contentSize.height - (contentOffset.y + layoutMeasurement.height);
                nearBottomRef.current = distanceFromEnd < 120;
              }}
              scrollEventThrottle={100}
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
                    {item.role === 'user' ? (
                      // User bubbles are plain text — no Markdown from users.
                      <Text
                        selectable
                        style={{
                          color: colors.onBrandPrimary,
                          fontSize: 15,
                          lineHeight: 21,
                        }}
                      >
                        {item.content}
                      </Text>
                    ) : (
                      // Assistant bubbles render Markdown (**bold**, lists,
                      // paragraphs, inline code). Safe: no HTML, no WebView.
                      <AiMarkdown
                        content={item.content}
                        color={colors.onSurface}
                        fontSize={15}
                      />
                    )}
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

        {/* Input dock — sticky over the tab bar. Measures itself via
            `onLayout` so the message list reserves the exact height.
            While the keyboard is open the home-indicator inset is covered
            by the keyboard and we must NOT add it as bottom padding, or
            the composer floats ~34 px above the keyboard with a gap. */}
        <View
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            if (h > 0 && Math.abs(h - composerH) > 2) setComposerH(h);
          }}
          style={[styles.inputDock, {
            backgroundColor: colors.surface,
            borderTopColor: colors.surfaceTertiary,
            paddingBottom: spacing.sm + (isKeyboardOpen ? 0 : Math.max(0, insets.bottom - spacing.sm)),
          }]}
        >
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

      {/* Conversations history modal (bottom sheet-like). */}
      <Modal visible={historyOpen} transparent animationType="slide" onRequestClose={() => setHistoryOpen(false)}>
        <Pressable style={styles.histBackdrop} onPress={() => setHistoryOpen(false)}>
          <Pressable style={[styles.histSheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + spacing.md }]} onPress={() => {}}>
            <View style={styles.histHeader}>
              <Text style={[styles.histTitle, { color: colors.onSurface }]}>
                {t('assistant.history_title', { defaultValue: 'Le tue conversazioni' })}
              </Text>
              <Pressable
                testID="assistant-history-close"
                onPress={() => setHistoryOpen(false)}
                style={[styles.iconBtn, { backgroundColor: colors.surfaceSecondary }]}
              >
                <Ionicons name="close" size={20} color={colors.onSurface} />
              </Pressable>
            </View>
            {historyLoading ? (
              <View style={{ paddingVertical: spacing.xxl }}>
                <ActivityIndicator color={colors.brandPrimary} />
              </View>
            ) : sessions.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: spacing.xxl }}>
                <Ionicons name="chatbubbles-outline" size={32} color={colors.onSurfaceTertiary} />
                <Text style={{ color: colors.onSurfaceTertiary, marginTop: spacing.md }}>
                  {t('assistant.history_empty', { defaultValue: 'Nessuna conversazione salvata.' })}
                </Text>
              </View>
            ) : (
              <FlatList
                testID="assistant-history-list"
                data={sessions}
                keyExtractor={(s) => s.session_id}
                contentContainerStyle={{ paddingHorizontal: spacing.md, paddingBottom: spacing.md }}
                ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
                renderItem={({ item }) => (
                  <View style={[styles.sessionRow, {
                    backgroundColor: item.session_id === sessionId ? colors.brandPrimary + '18' : colors.surfaceSecondary,
                    borderColor: item.session_id === sessionId ? colors.brandPrimary : 'transparent',
                  }]}>
                    <Pressable
                      testID={`hist-open-${item.session_id}`}
                      onPress={() => openSession(item.session_id)}
                      style={{ flex: 1 }}
                    >
                      <Text style={[styles.sessionTitle, { color: colors.onSurface }]} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <Text style={{ color: colors.onSurfaceTertiary, fontSize: 12, marginTop: 2 }}>
                        {formatDate(item.updated_at)} · {t('assistant.history_msg_count', { count: item.message_count, defaultValue: `${item.message_count} messaggi` })}
                      </Text>
                    </Pressable>
                    <Pressable
                      testID={`hist-delete-${item.session_id}`}
                      onPress={() => deleteSession(item.session_id)}
                      hitSlop={8}
                      style={{ padding: 8 }}
                    >
                      <Ionicons name="trash-outline" size={18} color={colors.onSurfaceTertiary} />
                    </Pressable>
                  </View>
                )}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>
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
  histBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  histSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '80%', paddingTop: spacing.md },
  histHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.xl, paddingBottom: spacing.md },
  histTitle: { fontSize: 18, fontWeight: '700', letterSpacing: -0.3 },
  sessionRow: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.md, borderWidth: 1 },
  sessionTitle: { fontSize: 14, fontWeight: '600' },
});
