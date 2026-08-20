/**
 * Twin V2 — Onboarding Wizard (Session 2).
 * Route: /dev/twin-onboarding
 *
 * Flow (single-page, step state):
 *   1) Name & floor count
 *   2) Room composer (add / rename / delete + preset picker per category)
 *   3) Review → save → jump to editor
 *
 * Persistence: AsyncStorage via home-config-storage.ts (S3 will add Mongo sync).
 * NO minimum-room requirement (per user directive): free composition allowed.
 */
/* eslint-disable react/no-unknown-property */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, Pressable, Modal, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { emptyConfig, loadHomeConfig, saveHomeConfigAndSync, syncHomeConfig, type HomeConfig, type UserRoom } from '@/src/twin3d/home-config-storage';
import { CATEGORIES, presetsForCategory, type PresetCategory } from '@/src/twin3d/preset-catalog';
import { autoLayout } from '@/src/twin3d/auto-layout';
import { getPreset } from '@/src/twin3d/editor/room-preset-registry';
import { PresetThumbnail, ThumbnailWorker } from '@/src/twin3d/editor/PresetThumbnail';
import { HomeTPM } from '@/src/api';

type Step = 'basics' | 'compose' | 'review';

function uid() { return 'r_' + Math.random().toString(36).slice(2, 10); }

export default function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('basics');
  const [cfg, setCfg] = useState<HomeConfig>(emptyConfig());
  const [pickerCat, setPickerCat] = useState<PresetCategory | null>(null);
  const [pickerFloor, setPickerFloor] = useState<number>(0);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');

  useEffect(() => {
    // Preload existing config: try backend sync first, fall back to local
    (async () => {
      const outcome = await syncHomeConfig();
      if (outcome.status === 'ok' || outcome.status === 'offline' || outcome.status === 'conflict_resolved') {
        if (outcome.config) setCfg(outcome.config);
        return;
      }
      const existing = await loadHomeConfig();
      if (existing) setCfg(existing);
    })();
  }, []);

  const roomsByFloor = useMemo(() => {
    const map = new Map<number, UserRoom[]>();
    for (let f = 0; f < cfg.floorCount; f++) map.set(f, []);
    for (const r of cfg.rooms) {
      const list = map.get(r.floor) ?? [];
      list.push(r);
      map.set(r.floor, list);
    }
    return map;
  }, [cfg.rooms, cfg.floorCount]);

  const addRoom = (presetId: string, floor: number) => {
    const preset = getPreset(presetId);
    const cat = CATEGORIES.find(c => presetsForCategory(c).some(p => p.presetId === presetId));
    const baseLabel = preset?.label || cat?.label || 'Stanza';
    // count same category on this floor for numbering
    const existing = cfg.rooms.filter(r => {
      const p = getPreset(r.presetId);
      return p && preset && p.roomType === preset.roomType && r.floor === floor;
    }).length;
    const displayName = existing === 0 ? baseLabel : `${baseLabel} ${existing + 1}`;
    setCfg(prev => ({
      ...prev,
      rooms: [...prev.rooms, { roomId: uid(), presetId, displayName, floor }],
    }));
  };
  const deleteRoom = (roomId: string) =>
    setCfg(prev => ({ ...prev, rooms: prev.rooms.filter(r => r.roomId !== roomId) }));
  const renameRoom = (roomId: string, name: string) =>
    setCfg(prev => ({ ...prev, rooms: prev.rooms.map(r => r.roomId === roomId ? { ...r, displayName: name } : r) }));

  const goSaveAndEnterEditor = async () => {
    // Auto-link Twin rooms to HomeTPM rooms by name (case-insensitive, trimmed).
    // If no HomeTPM room matches, the Twin room stays unlinked and Room View
    // simply shows no appliance markers (safe default).
    let linkedRooms = cfg.rooms;
    try {
      const hRooms = await HomeTPM.rooms();
      const byName = new Map<string, string>();
      for (const r of hRooms) {
        const key = String(r.name || '').trim().toLowerCase();
        if (key) byName.set(key, r.id);
      }
      linkedRooms = cfg.rooms.map((ur) => {
        if (ur.linkedRoomId) return ur;
        const match = byName.get(ur.displayName.trim().toLowerCase());
        return match ? { ...ur, linkedRoomId: match } : ur;
      });
    } catch {
      // No HomeTPM available (or user offline). Keep the Twin unlinked;
      // the user can still complete onboarding and see the 3D overview.
    }
    const placements = autoLayout(linkedRooms);
    const saved: HomeConfig = { ...cfg, rooms: linkedRooms, placements };
    const localSaved = await saveHomeConfigAndSync(saved);
    const meta = localSaved._meta;
    const linkedCount = linkedRooms.filter((r) => r.linkedRoomId).length;
    const syncNote = meta?.pendingSync
      ? '\n\n⚠️ Sincronizzazione backend in corso (o offline). I dati sono salvati sul dispositivo.'
      : '\n\n✓ Sincronizzata con il cloud.';
    const linkNote = linkedCount > 0
      ? `\n\n🔗 ${linkedCount}/${linkedRooms.length} stanze collegate ai tuoi elettrodomestici HomeTPM.`
      : '';
    Alert.alert(
      'Casa salvata',
      `${cfg.rooms.length} stanz${cfg.rooms.length === 1 ? 'a' : 'e'} salvat${cfg.rooms.length === 1 ? 'a' : 'e'}.${syncNote}${linkNote}\n\nApri l'editor?`,
      [
        { text: 'Rimani', style: 'cancel' },
        { text: 'Apri editor', onPress: () => router.replace('/twin-overview') },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable style={styles.hIconBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={20} color="#333" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Configura Casa</Text>
          <Text style={styles.subtitle}>Passo {step === 'basics' ? 1 : step === 'compose' ? 2 : 3} di 3</Text>
        </View>
      </View>

      {step === 'basics' && (
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={styles.label}>Nome della casa</Text>
          <TextInput style={styles.input} value={cfg.homeName} onChangeText={v => setCfg(p => ({ ...p, homeName: v }))} placeholder="Es. Casa di famiglia" />
          <Text style={styles.label}>Numero piani</Text>
          <View style={styles.floorRow}>
            {[1,2,3,4,5].map(n => (
              <Pressable key={n} style={[styles.floorPill, cfg.floorCount === n && styles.floorPillActive]}
                onPress={() => setCfg(p => ({ ...p, floorCount: n, rooms: p.rooms.filter(r => r.floor < n) }))}>
                <Text style={[styles.floorPillText, cfg.floorCount === n && { color: '#FFF' }]}>{n}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={styles.primaryBtn} onPress={() => setStep('compose')}>
            <Text style={styles.primaryBtnText}>Avanti</Text>
          </Pressable>
        </ScrollView>
      )}

      {step === 'compose' && (
        <ScrollView contentContainerStyle={styles.scroll}>
          {Array.from({ length: cfg.floorCount }, (_, f) => (
            <View key={f} style={styles.floorBox}>
              <View style={styles.floorHead}>
                <Text style={styles.floorTitle}>Piano {f + 1}</Text>
                <Pressable style={styles.addBtn} onPress={() => { setPickerFloor(f); setPickerCat(CATEGORIES[0]); }}>
                  <Ionicons name="add" size={18} color="#FFF" />
                  <Text style={styles.addBtnText}>Aggiungi stanza</Text>
                </Pressable>
              </View>
              {(roomsByFloor.get(f) ?? []).length === 0 && (
                <Text style={styles.emptyHint}>Nessuna stanza. Tocca "Aggiungi stanza" per iniziare.</Text>
              )}
              {(roomsByFloor.get(f) ?? []).map((r) => (
                <View key={r.roomId} style={styles.roomRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.roomName}>{r.displayName}</Text>
                    <Text style={styles.roomSub}>{getPreset(r.presetId)?.label ?? r.presetId}</Text>
                  </View>
                  <Pressable onPress={() => { setEditingRoomId(r.roomId); setRenameDraft(r.displayName); }}>
                    <Ionicons name="pencil" size={18} color="#666" style={{ marginRight: 12 }} />
                  </Pressable>
                  <Pressable onPress={() => deleteRoom(r.roomId)}>
                    <Ionicons name="trash-outline" size={18} color="#C33" />
                  </Pressable>
                </View>
              ))}
            </View>
          ))}
          <View style={styles.navRow}>
            <Pressable style={styles.secondaryBtn} onPress={() => setStep('basics')}>
              <Text style={styles.secondaryBtnText}>Indietro</Text>
            </Pressable>
            <Pressable style={styles.primaryBtn} onPress={() => setStep('review')}>
              <Text style={styles.primaryBtnText}>Avanti</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}

      {step === 'review' && (
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={styles.reviewH}>{cfg.homeName}</Text>
          <Text style={styles.reviewSub}>{cfg.floorCount} pian{cfg.floorCount === 1 ? 'o' : 'i'} · {cfg.rooms.length} stanz{cfg.rooms.length === 1 ? 'a' : 'e'}</Text>
          {Array.from({ length: cfg.floorCount }, (_, f) => (
            <View key={f} style={{ marginTop: 16 }}>
              <Text style={styles.reviewFloor}>Piano {f + 1} ({(roomsByFloor.get(f) ?? []).length})</Text>
              {(roomsByFloor.get(f) ?? []).map(r => (
                <Text key={r.roomId} style={styles.reviewRoom}>• {r.displayName}</Text>
              ))}
            </View>
          ))}
          {cfg.rooms.length === 0 && (
            <Text style={styles.emptyHint}>Nessuna stanza. Torna al passo 2 per aggiungerne.</Text>
          )}
          <View style={styles.navRow}>
            <Pressable style={styles.secondaryBtn} onPress={() => setStep('compose')}>
              <Text style={styles.secondaryBtnText}>Indietro</Text>
            </Pressable>
            <Pressable style={[styles.primaryBtn, cfg.rooms.length === 0 && styles.btnDisabled]} disabled={cfg.rooms.length === 0} onPress={goSaveAndEnterEditor}>
              <Text style={styles.primaryBtnText}>Salva & apri editor</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}

      {/* PRESET PICKER MODAL */}
      <Modal transparent animationType="slide" visible={!!pickerCat} onRequestClose={() => setPickerCat(null)}>
        <View style={styles.modalWrap}>
          <ThumbnailWorker />
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Aggiungi stanza — Piano {pickerFloor + 1}</Text>
              <Pressable onPress={() => setPickerCat(null)}><Ionicons name="close" size={22} color="#333" /></Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 56 }}>
              <View style={styles.catRow}>
                {CATEGORIES.map(c => (
                  <Pressable key={c.key} onPress={() => setPickerCat(c)}
                    style={[styles.catChip, pickerCat?.key === c.key && styles.catChipActive]}>
                    <Ionicons name={c.icon as any} size={14} color={pickerCat?.key === c.key ? '#FFF' : '#333'} />
                    <Text style={[styles.catChipText, pickerCat?.key === c.key && { color: '#FFF' }]}>{c.label}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
            <ScrollView contentContainerStyle={{ paddingVertical: 10 }}>
              {pickerCat && presetsForCategory(pickerCat).length === 0 && (
                <Text style={styles.emptyHint}>Nessun preset disponibile in questa categoria.</Text>
              )}
              {pickerCat && presetsForCategory(pickerCat).map(p => (
                <Pressable key={p.presetId} style={styles.presetRow} onPress={() => { addRoom(p.presetId, pickerFloor); setPickerCat(null); }}>
                  <PresetThumbnail presetId={p.presetId} size={48} fallbackIcon={pickerCat.icon} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.presetLabel}>{p.label}</Text>
                    <Text style={styles.presetMeta}>{p.presetId} · {p.shellWidth}×{p.shellLength}m{p.environmentType === 'outdoor' ? ' · outdoor' : ''}</Text>
                  </View>
                  <Ionicons name="add-circle" size={22} color="#248A59" />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* RENAME MODAL */}
      <Modal transparent animationType="fade" visible={!!editingRoomId} onRequestClose={() => setEditingRoomId(null)}>
        <View style={styles.modalWrap}>
          <View style={[styles.modalCard, { maxHeight: 220 }]}>
            <Text style={styles.modalTitle}>Rinomina stanza</Text>
            <TextInput style={styles.input} value={renameDraft} onChangeText={setRenameDraft} placeholder="Es. Camera Gaia" autoFocus />
            <View style={styles.navRow}>
              <Pressable style={styles.secondaryBtn} onPress={() => setEditingRoomId(null)}>
                <Text style={styles.secondaryBtnText}>Annulla</Text>
              </Pressable>
              <Pressable style={styles.primaryBtn} onPress={() => { if (editingRoomId) renameRoom(editingRoomId, renameDraft.trim() || 'Stanza'); setEditingRoomId(null); }}>
                <Text style={styles.primaryBtnText}>Conferma</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F7F4EC' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 10, backgroundColor: '#F7F4EC', borderBottomWidth: 1, borderBottomColor: '#E1D9C7' },
  hIconBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#EEE7D5', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: '#25332B' },
  subtitle: { fontSize: 11, color: '#7A8378' },
  scroll: { padding: 16, paddingBottom: 60 },
  label: { fontSize: 13, color: '#3A463D', fontWeight: '700', marginTop: 12, marginBottom: 8 },
  input: { backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: '#25332B' },
  floorRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  floorPill: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC', alignItems: 'center', justifyContent: 'center' },
  floorPillActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  floorPillText: { fontSize: 16, fontWeight: '700', color: '#333' },
  primaryBtn: { flex: 1, backgroundColor: '#248A59', paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginTop: 20 },
  primaryBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  secondaryBtn: { flex: 1, backgroundColor: '#EEE7D5', paddingVertical: 14, borderRadius: 12, alignItems: 'center', marginTop: 20 },
  secondaryBtnText: { color: '#3A463D', fontSize: 15, fontWeight: '700' },
  btnDisabled: { opacity: 0.4 },
  navRow: { flexDirection: 'row', gap: 10 },
  floorBox: { backgroundColor: '#FFFCF3', borderWidth: 1, borderColor: '#E1D9C7', borderRadius: 14, padding: 12, marginBottom: 12 },
  floorHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  floorTitle: { fontSize: 15, fontWeight: '700', color: '#25332B' },
  addBtn: { flexDirection: 'row', gap: 4, alignItems: 'center', backgroundColor: '#248A59', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  addBtnText: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  emptyHint: { fontSize: 12, color: '#8B8A83', fontStyle: 'italic', paddingVertical: 6 },
  roomRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F0EAD6' },
  roomName: { fontSize: 14, fontWeight: '700', color: '#25332B' },
  roomSub: { fontSize: 11, color: '#7A8378', marginTop: 2 },
  reviewH: { fontSize: 22, fontWeight: '800', color: '#25332B' },
  reviewSub: { fontSize: 13, color: '#7A8378', marginTop: 4 },
  reviewFloor: { fontSize: 14, fontWeight: '700', color: '#3A463D', marginBottom: 6 },
  reviewRoom: { fontSize: 13, color: '#3A463D', paddingLeft: 8, lineHeight: 22 },
  modalWrap: { flex: 1, backgroundColor: '#00000080', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#F7F4EC', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, maxHeight: '75%' },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: '#25332B' },
  catRow: { flexDirection: 'row', gap: 6, paddingVertical: 4 },
  catChip: { flexDirection: 'row', gap: 4, alignItems: 'center', backgroundColor: '#FFF', borderWidth: 1, borderColor: '#DED4BC', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16 },
  catChipActive: { backgroundColor: '#248A59', borderColor: '#248A59' },
  catChipText: { fontSize: 12, fontWeight: '600', color: '#333' },
  presetRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F0EAD6', gap: 10 },
  presetThumb: { width: 40, height: 40, borderRadius: 8, backgroundColor: '#EFE9D8', alignItems: 'center', justifyContent: 'center' },
  presetLabel: { fontSize: 14, fontWeight: '700', color: '#25332B' },
  presetMeta: { fontSize: 11, color: '#7A8378', marginTop: 2 },
});
