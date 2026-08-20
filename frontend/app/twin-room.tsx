/**
 * Twin V2 Room View — production route (S5).
 * Route: /twin-room
 * Re-exports the DEV Room View screen.
 */
import { Redirect } from 'expo-router';
import React from 'react';
import { TWIN_V2_ENABLED } from '@/src/twin-feature-flag';
import RoomViewScreen from '@/app/dev/twin-room-view';

export default function TwinRoomProd() {
  if (!TWIN_V2_ENABLED) return <Redirect href="/" />;
  return <RoomViewScreen />;
}
