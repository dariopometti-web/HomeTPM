/**
 * Twin V2 Checkpoint Bus — Debug overlay per iOS/Android device.
 *
 * Ogni step critico del mount della scena chiama `ck('name', extra)`.
 * L'overlay `<TwinV2DebugOverlay>` mostra gli ultimi N checkpoint
 * DIRETTAMENTE sullo schermo, così puoi identificare l'ultimo step
 * raggiunto prima del crash senza aver bisogno del console log.
 *
 * Attivazione:
 *   • Automatica in __DEV__ (Expo Go / preview).
 *   • Anche in production: query param `?debug=1` sulla route o env var
 *     `EXPO_PUBLIC_TWIN_V2_DEBUG=1`.
 *
 * Costo: nullo. Buffer circolare di 40 righe in memoria.
 */
import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

type Entry = { t: number; name: string; extra?: string };

const BUFFER_SIZE = 40;
const buffer: Entry[] = [];
const listeners = new Set<() => void>();

// ── PERSISTENT LOG (survives native crashes/OOM/Jetsam) ────────────────
// Ogni checkpoint viene scritto anche su AsyncStorage in un buffer
// circolare. Se l'app viene killed da iOS, al restart possiamo leggere
// l'ultima entry per capire dove si è fermata.
const STORAGE_KEY = '@twin-v2-crash-log';
const PERSIST_LIMIT = 60;
let persistBuffer: Entry[] = [];
let persistTimer: ReturnType<typeof setTimeout> | null = null;

async function flushPersist() {
  persistTimer = null;
  try {
    // Recupera esistente + append + tail
    const existing = await AsyncStorage.getItem(STORAGE_KEY);
    let arr: Entry[] = existing ? JSON.parse(existing) : [];
    arr = arr.concat(persistBuffer);
    if (arr.length > PERSIST_LIMIT) arr = arr.slice(-PERSIST_LIMIT);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    persistBuffer = [];
  } catch {
    // storage failure non è critico per diagnostica
  }
}

function schedulePersist() {
  if (persistTimer) return;
  // Flush ogni 300ms (compromesso: no I/O troppo frequente ma non perdi
  // molto se crasha).
  persistTimer = setTimeout(flushPersist, 300);
}

/** Registra un checkpoint. Loggato in console, buffer overlay E AsyncStorage. */
export function ck(name: string, extra?: Record<string, unknown> | string) {
  const t = Date.now();
  const extraStr = extra == null ? undefined : typeof extra === 'string' ? extra : JSON.stringify(extra);
  const entry = { t, name, extra: extraStr };
  buffer.push(entry);
  if (buffer.length > BUFFER_SIZE) buffer.shift();
  persistBuffer.push(entry);
  if (persistBuffer.length > PERSIST_LIMIT) persistBuffer.shift();
  schedulePersist();
  // eslint-disable-next-line no-console
  console.log(`[TwinV2/ck] ${name}`, extraStr ?? '');
  listeners.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
}

/** Legge il log persistito (utile dopo restart post-crash). */
export async function readPersistentLog(): Promise<Entry[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Entry[];
  } catch {
    return [];
  }
}

/** Cancella il log persistente. */
export async function clearPersistentLog(): Promise<void> {
  try { await AsyncStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

/** Marker esplicito: "Sto per iniziare Twin V2" — utile per delimitare run. */
export function ckMarker(text: string) {
  ck(`════════ ${text} ════════`);
}

/** Hook per leggere il buffer in-memory + re-render on new entry. */
export function useCheckpoints(): Entry[] {
  const [snapshot, setSnapshot] = React.useState<Entry[]>(() => [...buffer]);
  React.useEffect(() => {
    const fn = () => setSnapshot([...buffer]);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return snapshot;
}

/** Overlay: box fisso in alto a destra, ultimi ~10 checkpoint. */
export function TwinV2DebugOverlay({ visible = true }: { visible?: boolean }) {
  const entries = useCheckpoints();
  if (!visible) return null;
  const t0 = entries[0]?.t ?? Date.now();
  const last = entries.slice(-12);
  return (
    <View style={styles.overlay} pointerEvents="none">
      <Text style={styles.header}>TwinV2/ck ({entries.length})</Text>
      <ScrollView style={styles.scroll}>
        {last.map((e, i) => (
          <Text key={i} style={styles.line} numberOfLines={2}>
            +{((e.t - t0) / 1000).toFixed(1)}s · {e.name}
            {e.extra ? ` ${e.extra}` : ''}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 60,
    right: 8,
    width: 220,
    maxHeight: 260,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 6,
    padding: 6,
    zIndex: 999,
  },
  header: {
    color: '#7AF0AF',
    fontSize: 9,
    fontWeight: '800',
    marginBottom: 3,
  },
  scroll: {
    maxHeight: 230,
  },
  line: {
    color: '#F0EDE3',
    fontSize: 8.5,
    marginTop: 1,
    fontFamily: 'monospace',
  },
});
