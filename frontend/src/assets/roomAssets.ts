/**
 * Room asset registry.
 *
 * Sep 2026 refactor:
 *   The former per-room 3D-render assets (`kitchen_large.webp`,
 *   `living_room_large.webp`, …) shipped a baked-in checkerboard
 *   background that couldn't be cleanly removed without leaving stray
 *   white pixels around the render. We therefore deleted them from the
 *   bundle and replaced the Room-detail Hero with a native
 *   icon+name+health header (see app/room/[id].tsx).
 *
 *   The only asset still referenced from the app is `HERO_AMBIENT`,
 *   used as the background behind the Home tab greeting (HeroHome).
 *
 *   Kept exports:
 *     • `HERO_AMBIENT` — required by src/components/premium/HeroHome.tsx.
 *
 *   Removed exports (dead code — see PR history if you need the previous
 *   API):
 *     • `LARGE` room→asset map
 *     • `roomAsset()` lookup function
 *     • `RoomAssetScale`, `CanonicalRoom` types
 *     • `CANONICAL_ROOMS` list
 *     • `canonicalRoom()` normaliser
 */
import type { ImageSourcePropType } from 'react-native';

// Ambient render used behind the Home-tab greeting. This is the only
// _large.webp still present in /assets/rooms/.
export const HERO_AMBIENT: ImageSourcePropType =
  require('@/assets/rooms/_hero_ambient_large.webp');
