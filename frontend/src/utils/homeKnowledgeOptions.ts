/**
 * B7 — Home Knowledge legacy-value normalizer (Oct 2026 v5).
 *
 * The database stores ONLY canonical option_key values (e.g. "balcony",
 * "radiators"). This helper exists for ONE narrow purpose: if a legacy
 * install happened to persist a raw display label — "Balcony", "Radiators"
 * — before the i18n refactor, we want the Edit screen to still appear
 * pre-selected with the correct chip. The compatibility map is strict
 * (no fuzzy matching, no AI) and only used in READS. Every WRITE goes
 * through the canonical taxonomy enforced by the backend.
 *
 * Returns the canonical option_key when a match is found, or the input
 * value unchanged otherwise so unknown free-text values are preserved.
 */
import type { HouseholdFieldKey } from '@/src/api';

const COMPAT_MAP: Partial<Record<HouseholdFieldKey, Record<string, string>>> = {
  outdoor_spaces: {
    // Canonical (lowercase) passthrough
    balcony: 'balcony', terrace: 'terrace', garden: 'garden', courtyard: 'courtyard', none: 'none',
    // Legacy raw English display labels
    Balcony: 'balcony', Terrace: 'terrace', Garden: 'garden', Courtyard: 'courtyard', None: 'none',
    // Legacy raw Italian display labels (early internal builds)
    Balcone: 'balcony', Terrazzo: 'terrace', Giardino: 'garden', Cortile: 'courtyard', Nessuno: 'none',
  },
  daytime_home_presence: {
    rarely: 'rarely', some_hours: 'some_hours', often: 'often',
    Rarely: 'rarely', 'Some hours': 'some_hours', Often: 'often',
    'Quasi mai': 'rarely', 'Alcune ore': 'some_hours', Spesso: 'often',
  },
  home_ventilation_habit: {
    rarely: 'rarely', occasional: 'occasional', daily: 'daily',
    Rarely: 'rarely', Occasionally: 'occasional', Daily: 'daily',
    Raramente: 'rarely', 'Qualche volta': 'occasional', 'Ogni giorno': 'daily',
  },
  heating_type: {
    radiators: 'radiators', underfloor: 'underfloor', fan_coil: 'fan_coil',
    air_only: 'air_only', other: 'other', unknown: 'unknown',
    Radiators: 'radiators', Underfloor: 'underfloor', 'Fan coil': 'fan_coil',
    'Air only': 'air_only', Other: 'other', Unknown: 'unknown',
    Termosifoni: 'radiators', Pavimento: 'underfloor', Ventilconvettori: 'fan_coil',
    'Solo aria': 'air_only', Altro: 'other', 'Non so': 'unknown',
  },
};

/**
 * Normalize a persisted value toward its canonical option_key. Falls
 * back to `null` when the field has no option taxonomy (room id, number)
 * or when the value is empty.
 */
export function normalizeKnowledgeOption(
  field_key: HouseholdFieldKey | string | undefined,
  raw: string | null | undefined,
): string | null {
  if (!field_key || raw == null) return null;
  const map = (COMPAT_MAP as Record<string, Record<string, string> | undefined>)[field_key];
  if (!map) return null;
  // Exact canonical match (fast path).
  if (Object.prototype.hasOwnProperty.call(map, raw)) return map[raw];
  // Case-insensitive fallback — covers "Balcony" / "BALCONY" variants
  // without turning the matcher into fuzzy logic.
  const lower = raw.toLowerCase();
  for (const key of Object.keys(map)) {
    if (key.toLowerCase() === lower) return map[key];
  }
  return null;
}
