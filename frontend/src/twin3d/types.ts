/**
 * Digital Twin V2 — Domain Model (iter 40)
 *
 * Fonte di verità unica per casa, stanze, elementi strutturali e oggetti.
 * Progettato per supportare:
 *   • Multi-floor (piano terra, primo piano, seminterrato, …)
 *   • Indoor + outdoor nello stesso world-space (giardino/piscina/patio)
 *   • Editing dichiarativo: HomeConfiguration è tutto ciò che serve
 *   • Object picking → { instanceId, assetId, roomId }
 *
 * Convenzioni:
 *   • Y-up, 1 Three.js unit = 1 metro reale.
 *   • Coordinate stanze in world-space assoluto (x, z centro pavimento).
 *   • Coordinate istanze/strutture in space LOCALE alla stanza (lx, lz, ly).
 *   • Nessuna normalizzazione delle dimensioni asset.
 */

export type RoomType =
  | 'kitchen'
  | 'living_room'
  | 'bedroom'
  | 'kids_room'
  | 'bathroom'
  | 'dining_room'
  | 'office'
  | 'laundry'
  | 'garage'
  | 'entry'
  | 'garden'
  | 'patio'
  | 'pool_area';

export type StructuralKind =
  | 'wall'         // divisorio interno
  | 'door'         // porta interna/esterna
  | 'window'       // finestra
  | 'opening'      // apertura senza porta
  | 'column'
  | 'floor_patch'; // pavimento locale opzionale (override rispetto al floor room)

/** Piano/livello della casa. floors è opzionale: se assente si assume un singolo livello a level=0. */
export interface FloorLevel {
  floorId: string;
  level: number;      // 0 = piano terra, 1 = primo piano, -1 = seminterrato, ...
  label?: string;
  baseY?: number;     // altezza in metri (default level * 3.0)
}

/** Placement di una stanza (o area esterna) nello world-space della casa. */
export interface RoomPlacement {
  roomId: string;
  type: RoomType;
  floorId?: string;   // opzionale: default single-floor implicito
  // World transform (metri)
  x: number;          // centro X
  z: number;          // centro Z
  rotationY: number;  // radianti
  // Footprint (metri)
  width: number;      // asse X locale
  length: number;     // asse Z locale
  height: number;     // asse Y (parete)
  // Meta
  label?: string;
  color?: string;     // colore brand per label overview
  outdoor?: boolean;  // true per garden/patio/pool_area
}

/** Elemento strutturale (muri, porte, finestre, colonne, pavimenti patch). */
export interface StructuralPlacement {
  structuralId: string;
  kind: StructuralKind;
  roomId: string;                 // la stanza a cui appartiene (per snap/picking)
  assetId?: string;               // GLB opzionale (es. door_internal, window_120)
  // Coordinate LOCALI alla stanza (metri)
  lx: number; lz: number; ly?: number;
  rotationY: number;              // 0 = allineato all'asse locale X
  length?: number;                // per muri: lunghezza segmento
  height?: number;                // per muri/porte/finestre
  thickness?: number;             // per muri: default 0.1
  tint?: string;
}

/** Istanza di un asset (arredo, elettrodomestico, decoro, veicolo, pianta, ...). */
export interface InstancePlacement {
  instanceId: string;             // UUID unico nella HomeConfiguration
  assetId: string;                // === filename stem del catalog (no aliases)
  roomId: string;                 // FK
  // Coordinate LOCALI alla stanza (metri, origin = centro pavimento della stanza)
  lx: number; lz: number; ly?: number;
  rotationY: number;              // radianti
  scale?: number;                 // default 1 — NIENTE normalizzazione forzata
  tint?: string;                  // material override (roughness/metalness auto)
  // Per collegamento futuro a scheda dispositivo/manutenzione:
  deviceRef?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface HomeConfiguration {
  homeId: string;
  version: number;                // schema version — bump alla prima migration
  label?: string;
  floors?: FloorLevel[];          // opzionale (single-floor default)
  rooms: RoomPlacement[];
  structural?: StructuralPlacement[];
  instances: InstancePlacement[];
}

// ── Object picking payload ─────────────────────────────────────────
export interface PickedInstance {
  instanceId: string;
  assetId: string;
  roomId: string;
  // Info aggiuntive utili al debug/UI
  worldX?: number;
  worldZ?: number;
}

// ── Asset catalog (mirror del catalog.json del pack) ──────────────
export interface CatalogAsset {
  assetId: string;
  file: string;
  category: string;
  dimensions_m: { x: number; y: number; z: number };
  tags?: string[];
}

export interface AssetCatalog {
  pack: string;
  assetCount: number;
  format: 'GLB';
  units: 'meters';
  coordinateSystem: 'Y-up';
  namingContract: string;
  assets: CatalogAsset[];
}
