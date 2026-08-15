# HomeTPM Kitchen 3D Starter Pack

30 reusable GLB assets for a lightweight 3D kitchen / Digital Twin prototype.

## Conventions
- Format: GLB
- Units: meters
- Coordinate system: Y-up
- Intended use: mobile real-time rendering
- Style: simplified realistic / premium stylized
- No brand-specific models
- Simple geometry and flat materials to keep assets lightweight

## Suggested Neo integration test
1. Import `kitchen_island.glb`, `refrigerator_double_door.glb`, `dining_table_140.glb`,
   `dining_chair.glb`, and `wall_panel_1m.glb`.
2. Verify scale, Y-up orientation, materials, shadows, and orbit camera.
3. If the viewer expects Z-up or another forward axis, normalize on import rather than
   modifying each asset manually.
4. Reuse instances for repeated objects such as chairs, cabinets and tiles.

See `catalog.json` for the complete asset list.
