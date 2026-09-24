/**
 * User Devices Store — mock HomeTPM data (iter 48)
 *
 * Simula i device che l'utente ha registrato nel suo profilo HomeTPM.
 * In produzione questo verrà rimpiazzato da persistence backend + query API.
 *
 * Struttura: `userDevices[roomId] = [device1, device2, ...]`
 * Un device può essere in una sola stanza. Il marker appare RUNTIME solo se:
 *   1. Il preset ha un anchor per quel deviceType
 *   2. L'utente ha registrato quel deviceType in quella stanza
 */

import type { DeviceType } from './device-anchors';

export interface UserDevice {
  id: string;
  deviceType: DeviceType;
  roomId: string;         // "kitchen_main" | "kitchen_02" etc. Per POC coincide con presetId
  /** Metadata HomeTPM (opzionale — usato per il card) */
  brand?: string;
  model?: string;
  installDate?: string;   // ISO
  /** Prossime manutenzioni */
  upcomingMaintenances?: {
    id: string;
    title: string;
    dueDate: string;      // ISO
    daysLeft?: number;
    status?: 'ok' | 'warning' | 'overdue';
  }[];
  /** Consumabili tipo filtri, sacchetti, sale, ecc. */
  consumables?: { name: string; nextRefillDate?: string }[];
  /** Storico attività (ultime N) */
  recentActivities?: { title: string; date: string }[];
}

// ═══ Mock user home ═══
// Utente ha 1 casa con 4 stanze (una per preset kitchen). Per POC ciascun
// preset ha diverso set di device registrati per validare il filtering.

export const MOCK_USER_DEVICES: Record<string, UserDevice[]> = {
  // kitchen_01: utente ha registrato SOLO fridge, oven, microwave (esempio user brief)
  kitchen_01: [
    {
      id: 'dev_k01_oven',
      deviceType: 'oven',
      roomId: 'kitchen_01',
      brand: 'Bosch',
      model: 'HBG675BS1',
      installDate: '2023-04-15',
      upcomingMaintenances: [
        { id: 'm1', title: 'Pulizia catalitica', dueDate: '2026-08-10', daysLeft: 55, status: 'ok' },
      ],
      recentActivities: [
        { title: 'Sostituita guarnizione porta', date: '2026-02-11' },
      ],
    },
    {
      id: 'dev_k01_microwave',
      deviceType: 'microwave',
      roomId: 'kitchen_01',
      brand: 'Whirlpool',
      model: 'MWF421SL',
      upcomingMaintenances: [
        { id: 'm2', title: 'Pulizia interno', dueDate: '2026-06-30', daysLeft: 14, status: 'warning' },
      ],
    },
  ],

  // kitchen_02: fridge + cooktop + sink + hood (linear kitchen setup)
  kitchen_02: [
    {
      id: 'dev_k02_fridge',
      deviceType: 'fridge',
      roomId: 'kitchen_02',
      brand: 'Samsung',
      model: 'RF56K9540SR',
      installDate: '2024-01-20',
      upcomingMaintenances: [
        { id: 'm3', title: 'Sostituzione filtro acqua', dueDate: '2026-07-05', daysLeft: 19, status: 'warning' },
      ],
      consumables: [{ name: 'Filtro acqua HAF-CIN', nextRefillDate: '2026-07-05' }],
    },
    {
      id: 'dev_k02_cooktop',
      deviceType: 'cooktop',
      roomId: 'kitchen_02',
      brand: 'Smeg',
      model: 'SR964NGH',
      upcomingMaintenances: [],
    },
    {
      id: 'dev_k02_sink',
      deviceType: 'sink',
      roomId: 'kitchen_02',
      brand: 'Franke',
      model: 'MRG 620',
    },
    {
      id: 'dev_k02_hood',
      deviceType: 'hood',
      roomId: 'kitchen_02',
      brand: 'Elica',
      model: 'ELIBLOC HT',
      upcomingMaintenances: [
        { id: 'm4', title: 'Cambio filtri carbone', dueDate: '2026-06-20', daysLeft: 4, status: 'overdue' },
      ],
      consumables: [{ name: 'Filtri carbone attivo', nextRefillDate: '2026-06-20' }],
    },
  ],

  // kitchen_03: fridge + oven + cooktop + microwave + coffee_machine (utente "full stack")
  kitchen_03: [
    {
      id: 'dev_k03_fridge',
      deviceType: 'fridge',
      roomId: 'kitchen_03',
      brand: 'Liebherr',
      model: 'CNsff 5203',
      upcomingMaintenances: [],
    },
    {
      id: 'dev_k03_oven',
      deviceType: 'oven',
      roomId: 'kitchen_03',
      brand: 'Miele',
      model: 'H 7264 BP',
      upcomingMaintenances: [
        { id: 'm5', title: 'Autopulizia pirolitica', dueDate: '2026-07-15', daysLeft: 29, status: 'ok' },
      ],
    },
    {
      id: 'dev_k03_cooktop',
      deviceType: 'cooktop',
      roomId: 'kitchen_03',
      brand: 'Miele',
      model: 'KM 7684',
    },
    {
      id: 'dev_k03_microwave',
      deviceType: 'microwave',
      roomId: 'kitchen_03',
      brand: 'Panasonic',
      model: 'NN-DF385',
    },
    {
      id: 'dev_k03_coffee',
      deviceType: 'coffee_machine',
      roomId: 'kitchen_03',
      brand: 'De\'Longhi',
      model: 'Dinamica Plus',
      upcomingMaintenances: [
        { id: 'm6', title: 'Decalcificazione', dueDate: '2026-07-01', daysLeft: 15, status: 'warning' },
      ],
      consumables: [{ name: 'Cartuccia decalcificante', nextRefillDate: '2026-07-01' }],
    },
  ],

  // kitchen_04: fridge + cooktop + sink + oven + dishwasher (utente moderno)
  kitchen_04: [
    {
      id: 'dev_k04_fridge',
      deviceType: 'fridge',
      roomId: 'kitchen_04',
      brand: 'Bosch',
      model: 'KGN39XL45',
      upcomingMaintenances: [],
    },
    {
      id: 'dev_k04_cooktop',
      deviceType: 'cooktop',
      roomId: 'kitchen_04',
      brand: 'Whirlpool',
      model: 'AKT 8090',
    },
    {
      id: 'dev_k04_sink',
      deviceType: 'sink',
      roomId: 'kitchen_04',
      brand: 'Blanco',
      model: 'ZIA 45S',
    },
    {
      id: 'dev_k04_oven',
      deviceType: 'oven',
      roomId: 'kitchen_04',
      brand: 'AEG',
      model: 'BEB331010M',
      upcomingMaintenances: [
        { id: 'm7', title: 'Controllo termostato', dueDate: '2026-09-01', daysLeft: 77, status: 'ok' },
      ],
    },
    {
      id: 'dev_k04_dishwasher',
      deviceType: 'dishwasher',
      roomId: 'kitchen_04',
      brand: 'Bosch',
      model: 'SMV4HVX31E',
      upcomingMaintenances: [
        { id: 'm8', title: 'Pulizia filtri', dueDate: '2026-06-25', daysLeft: 9, status: 'warning' },
      ],
      consumables: [{ name: 'Sale rigenerante', nextRefillDate: '2026-08-10' }, { name: 'Brillantante', nextRefillDate: '2026-07-15' }],
    },
  ],

  bedroom_01: [
    { id: 'dev_b01_bed', deviceType: 'bed', roomId: 'bedroom_01', brand: 'Simmons', model: 'Beautyrest Silver', installDate: '2023-06-10',
      upcomingMaintenances: [{ id: 'mb1', title: 'Rotazione materasso', dueDate: '2026-07-20', daysLeft: 34, status: 'ok' }] },
    { id: 'dev_b01_ac',  deviceType: 'ac',  roomId: 'bedroom_01', brand: 'Daikin', model: 'Perfera 3.5kW',
      upcomingMaintenances: [{ id: 'mb2', title: 'Pulizia filtri AC', dueDate: '2026-06-22', daysLeft: 6, status: 'warning' }],
      consumables: [{ name: 'Filtro polveri sottili', nextRefillDate: '2026-06-22' }] },
  ],

  bedroom_02: [
    { id: 'dev_b02_bed',      deviceType: 'bed',      roomId: 'bedroom_02', brand: 'Emma', model: 'Original',
      upcomingMaintenances: [{ id: 'mb3', title: 'Rotazione materasso', dueDate: '2026-08-01', daysLeft: 46, status: 'ok' }] },
    { id: 'dev_b02_tv',       deviceType: 'tv',       roomId: 'bedroom_02', brand: 'Samsung', model: 'QE43Q60C' },
    { id: 'dev_b02_radiator', deviceType: 'radiator', roomId: 'bedroom_02', brand: 'Irsap', model: 'Tesi 3',
      upcomingMaintenances: [{ id: 'mb4', title: 'Sfiato aria', dueDate: '2026-10-15', daysLeft: 121, status: 'ok' }] },
  ],

  dining_01: [
    { id: 'dev_d01_table',      deviceType: 'dining_table', roomId: 'dining_01', brand: 'Calligaris', model: 'Tavolo Omnia' },
    { id: 'dev_d01_chandelier', deviceType: 'chandelier',   roomId: 'dining_01', brand: 'Foscarini', model: 'Twiggy',
      consumables: [{ name: 'Lampadine LED E14 (6 pz)', nextRefillDate: '2027-01-15' }] },
    { id: 'dev_d01_ac',         deviceType: 'ac',           roomId: 'dining_01', brand: 'Mitsubishi', model: 'MSZ-LN35VG',
      upcomingMaintenances: [{ id: 'md1', title: 'Manutenzione stagionale', dueDate: '2026-09-30', daysLeft: 106, status: 'ok' }] },
  ],

  living_01: [
    { id: 'dev_l01_sofa', deviceType: 'sofa', roomId: 'living_01', brand: 'Poltronesofà', model: 'Positano',
      upcomingMaintenances: [{ id: 'ml1', title: 'Pulizia tessuti', dueDate: '2026-07-01', daysLeft: 15, status: 'warning' }] },
    { id: 'dev_l01_tv',   deviceType: 'tv',   roomId: 'living_01', brand: 'LG',  model: 'OLED65C3' },
    { id: 'dev_l01_ac',   deviceType: 'ac',   roomId: 'living_01', brand: 'Panasonic', model: 'CS-XZ35',
      upcomingMaintenances: [{ id: 'ml2', title: 'Ricarica refrigerante', dueDate: '2026-06-18', daysLeft: 2, status: 'overdue' }] },
  ],

  living_02: [
    { id: 'dev_l02_sofa', deviceType: 'sofa', roomId: 'living_02', brand: 'Natuzzi', model: 'Editions B790',
      upcomingMaintenances: [{ id: 'ml3', title: 'Trattamento pelle', dueDate: '2026-08-15', daysLeft: 60, status: 'ok' }] },
    { id: 'dev_l02_tv',   deviceType: 'tv',   roomId: 'living_02', brand: 'Sony', model: 'A80L OLED',
      upcomingMaintenances: [] },
    { id: 'dev_l02_radiator', deviceType: 'radiator', roomId: 'living_02', brand: 'DeltaCalor', model: 'Kelly',
      upcomingMaintenances: [{ id: 'ml4', title: 'Sfiato aria', dueDate: '2026-10-01', daysLeft: 107, status: 'ok' }] },
  ],
};

/** Recupera i device registrati per una stanza. */
export function getUserDevicesForRoom(roomId: string): UserDevice[] {
  return MOCK_USER_DEVICES[roomId] ?? [];
}

/** Check se un device type è registrato in una stanza. */
export function hasUserDevice(roomId: string, deviceType: DeviceType): boolean {
  return MOCK_USER_DEVICES[roomId]?.some((d) => d.deviceType === deviceType) ?? false;
}

/** Recupera l'UserDevice per (roomId, deviceType) — usato per popolare il card. */
export function getUserDevice(roomId: string, deviceType: DeviceType): UserDevice | undefined {
  return MOCK_USER_DEVICES[roomId]?.find((d) => d.deviceType === deviceType);
}
