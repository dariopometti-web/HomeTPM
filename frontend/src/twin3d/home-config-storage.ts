/**
 * HomeConfiguration persisted locally via AsyncStorage.
 * S3 will add MongoDB sync — the shape is designed to be the same on both ends.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RoomPlacement } from './types';

const STORAGE_KEY = 'twin_v2_home_config_v1';

export interface UserRoom {
  roomId: string;         // stable uuid-like id
  presetId: string;       // registry preset key
  displayName: string;    // user-editable ("Bagno principale", "Camera Gaia")
  floor: number;          // 0-based floor index
}

export interface HomeConfig {
  homeName: string;
  floorCount: number;     // 1..5
  rooms: UserRoom[];
  placements?: RoomPlacement[]; // optional cached auto-layout (rebuilt on demand)
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

export async function loadHomeConfig(): Promise<HomeConfig | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HomeConfig;
    if (parsed?.schemaVersion !== 1) return null;
    return parsed;
  } catch { return null; }
}

export async function saveHomeConfig(cfg: HomeConfig): Promise<void> {
  const withTs = { ...cfg, updatedAt: new Date().toISOString() };
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(withTs));
}

export async function clearHomeConfig(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY);
}

export function emptyConfig(): HomeConfig {
  const now = new Date().toISOString();
  return {
    homeName: 'Casa mia',
    floorCount: 1,
    rooms: [],
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
  };
}
