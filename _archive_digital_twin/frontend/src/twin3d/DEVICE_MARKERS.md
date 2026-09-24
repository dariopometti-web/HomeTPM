# Device Markers — Current State & Roadmap (S4B, June 2026)

## Status: SEMI-MOCK (safe to render, not the final data source)

The Digital Twin V2 uses `src/twin3d/user-devices.ts` as the SOURCE of device
data for the Room View markers. This file is a **local MOCK** that ships with
hard-coded appliances for a small set of preset roomIds (e.g. `kitchen_01`,
`bedroom_02`). It is NOT wired to the production HomeTPM appliances API yet.

### Why we still use the mock in DEV

1. The Digital Twin V2 lives entirely under `/dev/*` — a sandboxed surface
   isolated from the production `(tabs)/*` routes by the Metro shim.
2. Wiring the real backend `/api/appliances` into the DEV twin would require
   mapping HomeTPM `appliance.room_id` → Twin V2 `RoomPlacement.roomId`, which
   only makes sense once S5 lands the twin behind the production feature flag.
3. The mock exercises the SAME rendering pipeline (`DeviceMarker3D`,
   `device-anchors`, `user-devices`) so the visual/UX behaviour of the S5
   production twin will be identical.

### Contract that will be respected in S5+

- `getUserDevicesForRoom(roomId)` will be re-implemented as a thin wrapper
  around `HomeTPM.appliances({ room_id })` (already available on the
  authenticated API — see `src/api.ts`).
- The marker filter (`activeAnchors`) in `twin-room-view.tsx` will remain
  unchanged: **a marker appears iff (device is registered by the user in
  this room) AND (an anchor for the same `deviceType` exists on the preset).**

### Position resolution rules (today)

- The 3D position of a marker inside a room is determined by the
  `device-anchors.ts` entry for the preset (fields `lx`, `ly`, `lz`).
- Anchors are hand-calibrated per preset (measured directly from the Meshy
  GLB bounding boxes). Confidence is tagged `high` / `medium` / `low`.
- **Multiple devices, same room**: each entry in `getUserDevicesForRoom` maps
  1:1 to the FIRST anchor whose `deviceType` matches. If a room has TWO ovens
  and only one `oven` anchor, only the first user device gets a marker (a
  console warning is emitted). This constraint is acceptable because in
  practice no household has two ovens in the same physical room.
- **Overview mode never renders markers** — this is enforced structurally by
  omitting the `DeviceMarker3D` from `twin-3d-multiroom.tsx` altogether.

### Migration path (planned)

- S5 will introduce `TwinDevicesAdapter` in `/app/frontend/src/twin3d/` that
  implements `getUserDevicesForRoom` on top of the HomeTPM API, replacing the
  mock. The mock will remain compiled into DEV builds only.
- Twin roomIds will get a persistent mapping to HomeTPM `Room.id` values via
  the onboarding wizard (already using UUID-like `roomId`s).
