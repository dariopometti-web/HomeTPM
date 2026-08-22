/**
 * Twin V2 — Crash Log Reader. Route: /dev/twin-crash-log
 *
 * Legge da AsyncStorage il buffer di checkpoint persistito da `ck()`
 * (twin-checkpoints.tsx). Sopravvive a native crash/OOM/Jetsam.
 *
 * Uso:
 *   1. L'utente apre l'app, va sulla Home, tap "Casa 3D".
 *   2. App muore (native crash).
 *   3. L'utente riapre l'app, apre `/dev/twin-crash-log`.
 *   4. Vede l'intera timeline degli ultimi checkpoint prima del crash.
 *
 * Include pulsante "Clear log" per resettare tra un test e l'altro.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Share, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { readPersistentLog, clearPersistentLog } from '@/src/twin3d/twin-checkpoints';

type Entry = { t: number; name: string; extra?: string };

export default function TwinCrashLog() {
  const router = useRouter();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    const rows = await readPersistentLog();
    setEntries(rows);
    setLoading(false);
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const clear = useCallback(async () => {
    await clearPersistentLog();
    await reload();
  }, [reload]);

  const share = useCallback(async () => {
    if (entries.length === 0) return;
    const t0 = entries[0].t;
    const text = entries.map((e) => {
      const dt = ((e.t - t0) / 1000).toFixed(2);
      return `+${dt}s  ${e.name}${e.extra ? ' ' + e.extra : ''}`;
    }).join('\n');
    try {
      await Share.share({ message: text, title: 'Twin V2 Crash Log' });
    } catch {
      // ignore
    }
  }, [entries]);

  const t0 = entries[0]?.t ?? Date.now();
  const last = entries[entries.length - 1];

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Top bar */}
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
        </Pressable>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={styles.title}>Twin V2 · Crash Log</Text>
          <Text style={styles.subtitle}>
            {loading ? 'Caricamento…' : `${entries.length} checkpoint persistiti`}
          </Text>
        </View>
        <Pressable onPress={reload} hitSlop={10} style={styles.btn}>
          <Ionicons name="refresh" size={16} color="#FFF" />
        </Pressable>
        <Pressable onPress={share} hitSlop={10} style={[styles.btn, { marginLeft: 6 }]} disabled={entries.length === 0}>
          <Ionicons name="share-outline" size={16} color="#FFF" />
        </Pressable>
        <Pressable onPress={clear} hitSlop={10} style={[styles.btn, styles.btnDanger, { marginLeft: 6 }]}>
          <Ionicons name="trash-outline" size={16} color="#FFF" />
        </Pressable>
      </View>

      {/* Last checkpoint spotlight */}
      {last && (
        <View style={styles.spotlight}>
          <Text style={styles.spotHead}>ULTIMO CHECKPOINT PRIMA DEL CRASH</Text>
          <Text style={styles.spotName}>{last.name}</Text>
          {last.extra ? <Text style={styles.spotExtra}>{last.extra}</Text> : null}
          <Text style={styles.spotTime}>+{((last.t - t0) / 1000).toFixed(2)}s dall'inizio</Text>
        </View>
      )}

      {/* Timeline */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
        {entries.length === 0 && !loading && (
          <View style={{ padding: 20, alignItems: 'center' }}>
            <Ionicons name="hourglass-outline" size={32} color="#666" />
            <Text style={{ color: '#B0B4BA', marginTop: 8, textAlign: 'center' }}>
              Nessun checkpoint persistito.{'\n'}
              Apri /twin-overview o /dev/twin-isolation e poi torna qui dopo un crash.
            </Text>
          </View>
        )}
        {entries.map((e, i) => (
          <View key={i} style={styles.row}>
            <Text style={styles.tsCol}>+{((e.t - t0) / 1000).toFixed(2)}s</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{e.name}</Text>
              {e.extra ? <Text style={styles.extra} numberOfLines={3}>{e.extra}</Text> : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0B0D' },
  topBar: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 12,
    backgroundColor: '#111214',
    borderBottomWidth: 1, borderBottomColor: '#22252A',
  },
  title: { color: '#FFF', fontSize: 15, fontWeight: '800' },
  subtitle: { color: '#B0B4BA', fontSize: 11, marginTop: 2 },
  btn: {
    width: 32, height: 32, borderRadius: 999,
    backgroundColor: '#22252A',
    alignItems: 'center', justifyContent: 'center',
  },
  btnDanger: { backgroundColor: '#5A2020' },
  spotlight: {
    margin: 12, padding: 12,
    backgroundColor: '#1A1F1B',
    borderRadius: 10,
    borderLeftWidth: 3, borderLeftColor: '#DC5A3E',
  },
  spotHead: { color: '#DC5A3E', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  spotName: { color: '#FFF', fontSize: 15, fontWeight: '700', marginTop: 4, ...Platform.select({ ios: { fontFamily: 'Menlo' }, default: { fontFamily: 'monospace' } }) },
  spotExtra: { color: '#B0B4BA', fontSize: 11, marginTop: 3, ...Platform.select({ ios: { fontFamily: 'Menlo' }, default: { fontFamily: 'monospace' } }) },
  spotTime: { color: '#7AF0AF', fontSize: 10, marginTop: 6 },
  row: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: '#22252A' },
  tsCol: { color: '#7AF0AF', fontSize: 10, width: 60, ...Platform.select({ ios: { fontFamily: 'Menlo' }, default: { fontFamily: 'monospace' } }) },
  name: { color: '#F0EDE3', fontSize: 11, fontWeight: '600', ...Platform.select({ ios: { fontFamily: 'Menlo' }, default: { fontFamily: 'monospace' } }) },
  extra: { color: '#B0B4BA', fontSize: 10, marginTop: 1, ...Platform.select({ ios: { fontFamily: 'Menlo' }, default: { fontFamily: 'monospace' } }) },
});
