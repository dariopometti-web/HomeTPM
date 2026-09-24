# Digital Twin Archive — HomeTPM

This folder contains the full source code, tests and pipeline for the
Digital Twin / Digital Home V3 feature developed for HomeTPM.

It has been ARCHIVED (moved out of the build path) on 2026 per product
pivot: HomeTPM will use static Hero images to represent the user's home
type, and delegate all real house data (rooms, appliances, tasks,
maintenance, consumables) to the existing management system.

Everything here is untracked by Metro / Expo and does NOT ship with the
distributed app. Restore by moving folders back to their original
locations if the feature is ever revived.

Removed heavy assets (delete definitively — not archived to save space):
  - assets/3d/         (261 MB)  GLB meshy models
  - assets/2d/         ( 77 MB)  pipeline runtime PNGs
  - assets/preview_v2/ ( 32 MB)  pipeline debug previews
  - assets/rooms_iso/  ( 27 MB)  isometric room illustrations
  - assets/hdr/        (0.4 MB)  HDR envmap for 3D lighting

Removed dependencies from active build:
  - three
  - @react-three/fiber
  - @react-three/drei
  - expo-gl
