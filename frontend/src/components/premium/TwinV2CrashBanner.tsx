/**
 * Banner sulla Home che appare SOLO se esiste log crash persistito da Twin V2.
 * Tap → /dev/twin-crash-log con timeline completa.
 */
import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { readPersistentLog, clearPersistentLog } from '@/src/twin3d/twin-checkpoints';

interface Props { colors: any; spacing: any }

export default function TwinV2CrashBanner({ colors, spacing }: Props) {
  const router = useRouter();
  const [lastName, setLastName] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const rows = await readPersistentLog();
    if (rows.length > 0) {
      setLastName(rows[rows.length - 1].name);
    } else {
      setLastName(null);
    }
  }, []);

  useEffect(() => {
    refresh();
    // Refresh ogni volta che la Home torna in focus (poll leggero)
    const interval = setInterval(refresh, 5000);
    return () => clearInterval(interval);
  }, [refresh]);

  if (!lastName) return null;

  return (
    <View style={{ paddingHorizontal: spacing.xl, marginTop: spacing.sm }}>
      <Pressable
        onPress={() => router.push('/dev/twin-crash-log')}
        style={({ pressed }) => [styles.banner, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Ionicons name="bug-outline" size={16} color="#DC5A3E" />
        <View style={{ flex: 1, marginLeft: 8 }}>
          <Text style={styles.title}>Twin V2 · log diagnostico disponibile</Text>
          <Text style={styles.sub} numberOfLines={1}>Ultimo step: {lastName}</Text>
        </View>
        <Pressable
          onPress={async (e) => {
            e.stopPropagation();
            await clearPersistentLog();
            await refresh();
          }}
          hitSlop={8}
        >
          <Ionicons name="close" size={16} color="#B0B4BA" />
        </Pressable>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#1A0F0D',
    borderLeftWidth: 3, borderLeftColor: '#DC5A3E',
    borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 8,
  },
  title: { color: '#F0EDE3', fontSize: 12, fontWeight: '700' },
  sub: { color: '#B0B4BA', fontSize: 10, marginTop: 1 },
});
