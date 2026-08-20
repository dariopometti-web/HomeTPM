/**
 * RoomBrowserModal — catalog picker for the Editor (S4).
 *
 * Used for Add and Replace flows. Renders category chips + a scrollable list
 * of matching presets with a small visual (Ionicons category glyph + size).
 * Real GLB thumbnails require an offscreen renderer; we keep the icon-based
 * preview for now (fast + zero extra bundle cost) and expose a hook so a
 * future pipeline can inject rasterized thumbnails without touching callers.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CATEGORIES, presetsForCategory, findCategoryByPresetId, type PresetCategory } from '@/src/twin3d/preset-catalog';
import type { RoomPresetDef } from '@/src/twin3d/editor/room-preset-registry';
import { PresetThumbnail, ThumbnailWorker } from '@/src/twin3d/editor/PresetThumbnail';

interface Props {
  visible: boolean;
  mode: 'add' | 'replace';
  currentPresetId?: string;
  onClose: () => void;
  onPick: (presetId: string) => void;
}

export function RoomBrowserModal({ visible, mode, currentPresetId, onClose, onPick }: Props) {
  const [activeCat, setActiveCat] = useState<PresetCategory>(CATEGORIES[0]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (visible && currentPresetId) {
      const cat = findCategoryByPresetId(currentPresetId);
      if (cat) setActiveCat(cat);
    }
  }, [visible, currentPresetId]);

  const presets = useMemo<RoomPresetDef[]>(() => {
    const list = presetsForCategory(activeCat);
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter((p) => p.presetId.toLowerCase().includes(q) || p.label.toLowerCase().includes(q));
  }, [activeCat, search]);

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <View style={styles.wrap}>
        {/* Off-screen worker that bakes ONE preset thumbnail at a time. */}
        <ThumbnailWorker />
        <View style={styles.card}>
          <View style={styles.head}>
            <Text style={styles.title}>
              {mode === 'add' ? 'Aggiungi stanza' : 'Sostituisci preset'}
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={22} color="#333" />
            </Pressable>
          </View>

          <TextInput
            style={styles.search}
            value={search}
            onChangeText={setSearch}
            placeholder="Cerca preset (es. kitchen, garden)"
            placeholderTextColor="#8B8A83"
            autoCapitalize="none"
          />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 56 }}>
            <View style={styles.catRow}>
              {CATEGORIES.map((c) => (
                <Pressable
                  key={c.key}
                  onPress={() => setActiveCat(c)}
                  style={[styles.catChip, activeCat.key === c.key && styles.catChipActive]}
                >
                  <Ionicons name={c.icon as any} size={14} color={activeCat.key === c.key ? '#FFF' : '#333'} />
                  <Text style={[styles.catChipText, activeCat.key === c.key && { color: '#FFF' }]}>{c.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <ScrollView contentContainerStyle={{ paddingVertical: 10, paddingBottom: 40 }}>
            {presets.length === 0 && (
              <Text style={styles.empty}>Nessun preset trovato in questa categoria.</Text>
            )}
            {presets.map((p) => {
              const isCurrent = p.presetId === currentPresetId;
              return (
                <Pressable
                  key={p.presetId}
                  style={[styles.row, isCurrent && styles.rowActive]}
                  onPress={() => onPick(p.presetId)}
                >
                  <PresetThumbnail presetId={p.presetId} size={56} fallbackIcon={activeCat.icon} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{p.label}</Text>
                    <Text style={styles.rowMeta}>
                      {p.presetId} · {p.shellWidth}×{p.shellLength}m
                      {p.environmentType === 'outdoor' ? ' · outdoor' : ''}
                      {isCurrent ? ' · attuale' : ''}
                    </Text>
                  </View>
                  <Ionicons
                    name={mode === 'add' ? 'add-circle' : 'swap-horizontal'}
                    size={22}
                    color={isCurrent ? '#B0B0B0' : '#248A59'}
                  />
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#00000080', justifyContent: 'flex-end' },
  card: { backgroundColor: '#F7F4EC', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, maxHeight: '80%' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { fontSize: 16, fontWeight: '700', color: '#25332B' },
  search: {
    backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#25332B', marginBottom: 8,
  },
  catRow: { flexDirection: 'row', gap: 6, paddingVertical: 4 },
  catChip: {
    flexDirection: 'row', gap: 4, alignItems: 'center',
    backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC',
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16,
  },
  catChipActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  catChipText: { fontSize: 12, fontWeight: '600', color: '#333' },
  empty: { fontSize: 12, color: '#8B8A83', fontStyle: 'italic', paddingVertical: 12, textAlign: 'center' },
  row: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#F0EAD6', gap: 10,
  },
  rowActive: { backgroundColor: '#EEF6EF' },
  thumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: '#EFE9D8', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 14, fontWeight: '700', color: '#25332B' },
  rowMeta: { fontSize: 11, color: '#7A8378', marginTop: 2 },
});
