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

type Entry = { t: number; name: string; extra?: string };

const BUFFER_SIZE = 40;
const buffer: Entry[] = [];
const listeners = new Set<() => void>();

/** Registra un checkpoint. Loggato sia in console che nel buffer overlay. */
export function ck(name: string, extra?: Record<string, unknown> | string) {
  const t = Date.now();
  const extraStr = extra == null ? undefined : typeof extra === 'string' ? extra : JSON.stringify(extra);
  buffer.push({ t, name, extra: extraStr });
  if (buffer.length > BUFFER_SIZE) buffer.shift();
  // Log anche in console per Metro/Flipper (quando raggiungibile).
  // eslint-disable-next-line no-console
  console.log(`[TwinV2/ck] ${name}`, extraStr ?? '');
  listeners.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
}

/** Hook per leggere il buffer + re-render on new entry. */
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
