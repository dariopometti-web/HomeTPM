# HomeTPM Premium 3D MegaPack v2

Definitive premium-stylized replacement library for the approved Digital Twin V2 architecture.

Assets: 147

Categories:
- structural: 25
- kitchen: 22
- living_room: 13
- bedroom: 11
- kids_room: 9
- office_study: 11
- bathroom: 11
- laundry: 8
- dining_room: 8
- entry: 7
- garden_outdoor: 15
- garage: 7

Key changes vs POC packs:
- richer geometry on hero objects
- embedded PBR materials
- architectural context included: walls, windows, doors, curtains, pictures, parquet, ceramic tiles, marble, trims, ceiling elements
- indoor + outdoor support
- real-world dimensions in meters
- naming contract validated 1:1
- no external texture dependencies, robust for Expo/Metro

Rules:
- assetId == filename without .glb
- resolve all paths from catalog.json
- 1 Three.js unit = 1 meter
- Y-up
- never normalize objects to one grid cell
- structural assets preserve actual footprint
- editor snapping can remain continuous + optional 0.05m snap

The pack is intentionally stylized-realistic rather than photorealistic. It is designed to look substantially more polished than the POC while remaining mobile-friendly.
