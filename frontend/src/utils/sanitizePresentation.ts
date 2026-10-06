/**
 * sanitizePresentation — HomeTPM 1.1 presentation safety layer.
 *
 * This module exists as a defense in depth against two classes of
 * presentation bugs that have been observed in production on devices
 * whose MongoDB `home_insights` collection holds LEGACY rows written
 * by older versions of the backend engine:
 *
 *   1. UNRESOLVED i18n TEMPLATE TOKENS — e.g. a body like
 *        "{{headline}} {{sub}}"
 *      is produced by the i18n layer when the backing `body_vars` dict
 *      does not contain `headline` / `sub` keys. The old
 *      `rule_appliance_missing_brand` wrote `body_vars = { category: ... }`
 *      with no `headline`/`sub`, and the frontend template now expects
 *      those two keys. Rows persisted by that older version will keep
 *      leaking the literal mustache tokens into the UI unless the
 *      presentation layer cleans them at render time. We intentionally
 *      do NOT run a destructive Mongo migration — the policy is to
 *      sanitize at the edge so legacy data stays intact for auditing.
 *
 *   2. RAW APPLIANCE ENUM / SLUG LEAK — e.g. the backend puts
 *        body_vars = { category: "ac" }
 *      in a row written by a release that did not yet pre-compose a
 *      localized Italian phrase. The frontend template becomes
 *        "I don't know the brand and model of your ac yet..."
 *      which exposes the internal slug directly. In some even older
 *      rows the backend concatenated the slug with a count, producing
 *      user-visible strings like "ac 1".
 *
 * Both classes are handled HERE, before text is handed off to the
 * React `<Text>` renderers.
 *
 * API surface:
 *   - sanitizePresentationText(input, opts)
 *   - sanitizeAppliancePresence(input, opts)
 *   - sanitizeInsightCopy({ title, body, body_vars, lang, fallbacks })
 *
 * The functions are pure (no React, no AsyncStorage, no network) so
 * they are also safely usable from tests.
 */
import { localizeDynamicText } from '@/src/utils/dynamicLocalization';

export type SupportedLang = 'it' | 'en';

export function normalizeLang(input?: string | null): SupportedLang {
  const s = (input || '').toLowerCase();
  if (s.startsWith('en')) return 'en';
  return 'it';
}

// -----------------------------------------------------------------------------
// Appliance category → human-readable label map.
//
// This is a presentation-only map used to UPGRADE raw internal slugs
// (e.g. "ac", "washer") into natural-language words at render time.
// It is intentionally kept in sync with the backend `_CATEGORY_LABELS`
// map in `intelligence_engine.py::rule_appliance_missing_brand` and
// with the frontend `appliance.categories.*` i18n table. Adding a new
// appliance category requires updating all three sources of truth.
//
// We keep two shapes per language:
//   - `.subject`  : "del tuo climatizzatore" / "your air conditioner"
//                   (grammatically complete, drop-in for sentences)
//   - `.noun`     : "climatizzatore" / "air conditioner"
//                   (bare noun, for titles and standalone labels)
// -----------------------------------------------------------------------------

type CatEntry = { subject: string; noun: string };

const CATEGORY_LABELS: Record<SupportedLang, Record<string, CatEntry>> = {
  it: {
    ac:              { subject: 'del tuo climatizzatore',          noun: 'climatizzatore' },
    air_conditioner: { subject: 'del tuo climatizzatore',          noun: 'climatizzatore' },
    washer:          { subject: 'della tua lavatrice',             noun: 'lavatrice' },
    dryer:           { subject: 'della tua asciugatrice',          noun: 'asciugatrice' },
    fridge:          { subject: 'del tuo frigorifero',             noun: 'frigorifero' },
    freezer:         { subject: 'del tuo congelatore',             noun: 'congelatore' },
    oven:            { subject: 'del tuo forno',                   noun: 'forno' },
    dishwasher:      { subject: 'della tua lavastoviglie',         noun: 'lavastoviglie' },
    coffee:          { subject: 'della tua macchina del caffè',    noun: 'macchina del caffè' },
    coffee_machine:  { subject: 'della tua macchina del caffè',    noun: 'macchina del caffè' },
    robot_vacuum:    { subject: 'del tuo robot aspirapolvere',     noun: 'robot aspirapolvere' },
    robot_mop:       { subject: 'del tuo robot lavapavimenti',     noun: 'robot lavapavimenti' },
    tv:              { subject: 'del tuo televisore',              noun: 'televisore' },
    boiler:          { subject: 'della tua caldaia',               noun: 'caldaia' },
    hood:            { subject: 'della tua cappa',                 noun: 'cappa' },
    range_hood:      { subject: 'della tua cappa',                 noun: 'cappa' },
    microwave:       { subject: 'del tuo microonde',               noun: 'microonde' },
    kettle:          { subject: 'del tuo bollitore',               noun: 'bollitore' },
    steam_iron:      { subject: 'del tuo ferro da stiro',          noun: 'ferro da stiro' },
    vacuum_cleaner:  { subject: 'del tuo aspirapolvere',           noun: 'aspirapolvere' },
    vacuum:          { subject: 'del tuo aspirapolvere',           noun: 'aspirapolvere' },
    air_purifier:    { subject: "del tuo purificatore d'aria",     noun: "purificatore d'aria" },
    humidifier:      { subject: 'del tuo umidificatore',           noun: 'umidificatore' },
    dehumidifier:    { subject: 'del tuo deumidificatore',         noun: 'deumidificatore' },
    heat_pump:       { subject: 'della tua pompa di calore',       noun: 'pompa di calore' },
    water_softener:  { subject: 'del tuo addolcitore',             noun: 'addolcitore' },
    photovoltaic:    { subject: 'del tuo impianto fotovoltaico',   noun: 'impianto fotovoltaico' },
    lawn_mower:      { subject: 'del tuo tagliaerba',              noun: 'tagliaerba' },
    hedge_trimmer:   { subject: 'del tuo tagliasiepi',             noun: 'tagliasiepi' },
    water_heater:    { subject: 'del tuo scaldabagno',             noun: 'scaldabagno' },
    solar_water_heater: { subject: 'del tuo scaldabagno solare',   noun: 'scaldabagno solare' },
    fan:             { subject: 'del tuo ventilatore',             noun: 'ventilatore' },
    heater:          { subject: 'del tuo riscaldamento',           noun: 'riscaldamento' },
    cooktop:         { subject: 'del tuo piano cottura',           noun: 'piano cottura' },
    induction_hob:   { subject: 'del tuo piano a induzione',       noun: 'piano a induzione' },
    wine_cellar:     { subject: 'della tua cantinetta vino',       noun: 'cantinetta vino' },
    toaster:         { subject: 'del tuo tostapane',               noun: 'tostapane' },
    blender:         { subject: 'del tuo frullatore',              noun: 'frullatore' },
    window_bot:      { subject: 'del tuo pulisci-vetri',           noun: 'pulisci-vetri' },
    sound_system:    { subject: 'del tuo impianto audio',          noun: 'impianto audio' },
    gaming_console:  { subject: 'della tua console',               noun: 'console' },
    smart_speaker:   { subject: 'del tuo smart speaker',           noun: 'smart speaker' },
    router:          { subject: 'del tuo router',                  noun: 'router' },
    security_camera: { subject: 'della tua videocamera',           noun: 'videocamera' },
    alarm_system:    { subject: 'del tuo antifurto',               noun: 'antifurto' },
    doorbell:        { subject: 'del tuo campanello smart',        noun: 'campanello smart' },
    smart_lock:      { subject: 'della tua serratura smart',       noun: 'serratura smart' },
    thermostat:      { subject: 'del tuo termostato',              noun: 'termostato' },
    electric_bike:   { subject: 'della tua bici elettrica',        noun: 'bici elettrica' },
    e_scooter:       { subject: 'del tuo monopattino',             noun: 'monopattino' },
    pressure_washer: { subject: 'della tua idropulitrice',         noun: 'idropulitrice' },
    irrigation:      { subject: 'del tuo impianto di irrigazione', noun: 'impianto di irrigazione' },
    pool_pump:       { subject: 'della tua pompa piscina',         noun: 'pompa piscina' },
    barbecue:        { subject: 'del tuo barbecue',                noun: 'barbecue' },
    fireplace:       { subject: 'del tuo camino',                  noun: 'camino' },
    wood_stove:      { subject: 'della tua stufa a legna',         noun: 'stufa a legna' },
    other:           { subject: 'del tuo dispositivo',             noun: 'dispositivo' },
  },
  en: {
    ac:              { subject: 'your air conditioner',    noun: 'air conditioner' },
    air_conditioner: { subject: 'your air conditioner',    noun: 'air conditioner' },
    washer:          { subject: 'your washing machine',    noun: 'washing machine' },
    dryer:           { subject: 'your dryer',              noun: 'dryer' },
    fridge:          { subject: 'your fridge',             noun: 'fridge' },
    freezer:         { subject: 'your freezer',            noun: 'freezer' },
    oven:            { subject: 'your oven',               noun: 'oven' },
    dishwasher:      { subject: 'your dishwasher',         noun: 'dishwasher' },
    coffee:          { subject: 'your coffee machine',     noun: 'coffee machine' },
    coffee_machine:  { subject: 'your coffee machine',     noun: 'coffee machine' },
    robot_vacuum:    { subject: 'your robot vacuum',       noun: 'robot vacuum' },
    robot_mop:       { subject: 'your robot mop',          noun: 'robot mop' },
    tv:              { subject: 'your TV',                 noun: 'TV' },
    boiler:          { subject: 'your boiler',             noun: 'boiler' },
    hood:             { subject: 'your range hood',        noun: 'range hood' },
    range_hood:       { subject: 'your range hood',        noun: 'range hood' },
    microwave:        { subject: 'your microwave',         noun: 'microwave' },
    kettle:           { subject: 'your kettle',            noun: 'kettle' },
    steam_iron:       { subject: 'your steam iron',        noun: 'steam iron' },
    vacuum_cleaner:   { subject: 'your vacuum',            noun: 'vacuum' },
    vacuum:           { subject: 'your vacuum',            noun: 'vacuum' },
    air_purifier:     { subject: 'your air purifier',      noun: 'air purifier' },
    humidifier:       { subject: 'your humidifier',        noun: 'humidifier' },
    dehumidifier:     { subject: 'your dehumidifier',      noun: 'dehumidifier' },
    heat_pump:        { subject: 'your heat pump',         noun: 'heat pump' },
    water_softener:   { subject: 'your water softener',    noun: 'water softener' },
    photovoltaic:     { subject: 'your solar system',      noun: 'solar system' },
    lawn_mower:       { subject: 'your lawn mower',        noun: 'lawn mower' },
    hedge_trimmer:    { subject: 'your hedge trimmer',     noun: 'hedge trimmer' },
    water_heater:     { subject: 'your water heater',      noun: 'water heater' },
    solar_water_heater: { subject: 'your solar water heater', noun: 'solar water heater' },
    fan:              { subject: 'your fan',               noun: 'fan' },
    heater:           { subject: 'your heater',            noun: 'heater' },
    cooktop:          { subject: 'your cooktop',           noun: 'cooktop' },
    induction_hob:    { subject: 'your induction hob',     noun: 'induction hob' },
    wine_cellar:      { subject: 'your wine cellar',       noun: 'wine cellar' },
    toaster:          { subject: 'your toaster',           noun: 'toaster' },
    blender:          { subject: 'your blender',           noun: 'blender' },
    window_bot:       { subject: 'your window-cleaning robot', noun: 'window-cleaning robot' },
    sound_system:     { subject: 'your sound system',      noun: 'sound system' },
    gaming_console:   { subject: 'your gaming console',    noun: 'gaming console' },
    smart_speaker:    { subject: 'your smart speaker',     noun: 'smart speaker' },
    router:           { subject: 'your router',            noun: 'router' },
    security_camera:  { subject: 'your security camera',   noun: 'security camera' },
    alarm_system:     { subject: 'your alarm system',      noun: 'alarm system' },
    doorbell:         { subject: 'your smart doorbell',    noun: 'smart doorbell' },
    smart_lock:       { subject: 'your smart lock',        noun: 'smart lock' },
    thermostat:       { subject: 'your thermostat',        noun: 'thermostat' },
    electric_bike:    { subject: 'your electric bike',     noun: 'electric bike' },
    e_scooter:        { subject: 'your e-scooter',         noun: 'e-scooter' },
    pressure_washer:  { subject: 'your pressure washer',   noun: 'pressure washer' },
    irrigation:       { subject: 'your irrigation system', noun: 'irrigation system' },
    pool_pump:        { subject: 'your pool pump',         noun: 'pool pump' },
    barbecue:         { subject: 'your barbecue',          noun: 'barbecue' },
    fireplace:        { subject: 'your fireplace',         noun: 'fireplace' },
    wood_stove:       { subject: 'your wood stove',        noun: 'wood stove' },
    other:            { subject: 'your appliance',         noun: 'appliance' },
  },
};

const GENERIC_SUBJECT: Record<SupportedLang, string> = {
  it: 'del tuo dispositivo',
  en: 'your appliance',
};

const GENERIC_NOUN: Record<SupportedLang, string> = {
  it: 'dispositivo',
  en: 'appliance',
};

export function applianceCategoryLabel(
  categoryKey: string | undefined | null,
  lang?: string | null,
  shape: 'subject' | 'noun' = 'subject',
): string {
  const L = normalizeLang(lang);
  const key = (categoryKey || '').toLowerCase().trim();
  if (!key) return shape === 'noun' ? GENERIC_NOUN[L] : GENERIC_SUBJECT[L];
  const entry = CATEGORY_LABELS[L][key];
  if (entry) return entry[shape];
  // Unknown slug — never render it raw. Fall back to generic.
  return shape === 'noun' ? GENERIC_NOUN[L] : GENERIC_SUBJECT[L];
}

// -----------------------------------------------------------------------------
// Generic token/slug sanitizer.
//
// Rules applied, in order:
//   1. If the text contains unresolved mustache tokens `{{foo}}`, each
//      token is replaced by a sensible fallback (if provided for `foo`
//      in `tokenFallbacks`) or stripped. Known `{{category}}` tokens
//      are resolved via the category label map using `categoryKey`.
//   2. Any standalone appearance of a known raw category slug (e.g. a
//      lone "ac" surrounded by whitespace or punctuation) is replaced
//      by its localized noun — handling the "ac 1" / "washer 2" class
//      of leaks from legacy backend writes.
//   3. Collapses double whitespace, trims, and normalizes leading
//      punctuation. If the result is empty we return "" so the caller
//      can decide between showing nothing and showing a localized
//      calm-state fallback.
// -----------------------------------------------------------------------------

const KNOWN_SLUGS = Array.from(
  new Set([...Object.keys(CATEGORY_LABELS.it), ...Object.keys(CATEGORY_LABELS.en)]),
).sort((a, b) => b.length - a.length); // longest first so "robot_vacuum" matches before "vacuum"

// Hermes-safe: no lookbehind. We capture an optional leading boundary
// character (start/space/punct) and reinsert it. Underscore is treated
// as part of the word so "robot_vacuum" matches as a single unit.
const SLUG_BOUNDARY = `(^|[^\\w])`;
const SLUG_WORD_RE = new RegExp(
  `${SLUG_BOUNDARY}(${KNOWN_SLUGS.map((s) => s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')).join('|')})(?![\\w])`,
  'gi',
);

const MUSTACHE_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

// -----------------------------------------------------------------------------
// CRASH FIX (Jun 2026, P0 — TestFlight 1.1.10 build 171 iPhone18,1 iOS 26.6.2)
//
// The previous implementation of `sanitizePresentationText` built ~55 fresh
// `new RegExp(...)` inside a hot loop ("noun<SPACE>digit" stripping, step 2b).
// Because `resolveMessage()` in HomeIntelligencePresence was NOT memoized, the
// Presence re-rendered 10-15 times during a single cinematic activation
// (phase transitions, observing dwell, intro step cycling, SignalField label
// rotation, closing state). Each render triggered sanitize twice (title + body),
// so a SINGLE activation created ~1500 RegExp objects and ran ~1500 replace()
// calls synchronously. Combined with Reanimated's worklet runtime (Thread 10
// in the Apple crash dump) and the Hades GC executor (Threads 7/8/11), this
// produced heavy memory pressure on Hermes. The reported crash is a SIGSEGV
// at `hermes::vm::GCScope::_newChunkAndPHV` while `stringPrototypeReplace`
// was walking a `regExpPrototypeSymbolReplace` — a signature match for that
// hot-path allocation storm.
//
// The fix is to lift all per-(lang, noun) RegExp construction to module load
// so the hot path never allocates a RegExp again. Replace() still runs, but
// it reuses the same compiled RegExp objects for the lifetime of the module.
// This drops the allocation count from ~1500/activation to ZERO.
// -----------------------------------------------------------------------------

type NounRegexEntry = { noun: string; re: RegExp };

const NOUN_INDEX_REGEX_BY_LANG: Record<SupportedLang, NounRegexEntry[]> = (() => {
  const out = { it: [] as NounRegexEntry[], en: [] as NounRegexEntry[] };
  for (const lang of Object.keys(CATEGORY_LABELS) as SupportedLang[]) {
    const nouns = Array.from(
      new Set(Object.values(CATEGORY_LABELS[lang]).map((e) => e.noun)),
    ).sort((a, b) => b.length - a.length);
    out[lang] = nouns.map((noun) => {
      const escaped = noun.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { noun, re: new RegExp(`(^|[^\\w])${escaped}\\s+\\d+(?![\\w])`, 'gi') };
    });
  }
  return out;
})();

// -----------------------------------------------------------------------------
// Room default-name localization table.
//
// The backend stores a `name` for each room using whatever label the UI
// picked when the room was created (very often an EN preset like
// "Living Room" / "Kitchen" / "Bedroom" even for IT accounts seeded
// before preset-key renames were persisted). Insight copy generators
// embed this raw `name` into sentences:
//     "Mi manca qualche informazione sul tuo climatizzatore in Living Room."
// The brief requires presentation-time localization WITHOUT touching
// the DB. We do it with a bidirectional table keyed by language.
//
// Each entry = { localized label → room preset key }. We derive the
// reverse map (preset key → localized label per lang) at module load.
//
// `translateRoomName` in `api.ts` already localizes rooms we display
// standalone; this table covers rooms EMBEDDED IN BACKEND SENTENCES
// (the only place a raw `name` can slip through).
// -----------------------------------------------------------------------------

type RoomKey =
  | 'living_room' | 'kitchen' | 'bedroom' | 'bathroom' | 'office' | 'laundry'
  | 'garage' | 'hallway' | 'dining' | 'dining_room' | 'kids_room' | 'storage'
  | 'balcony' | 'terrace' | 'garden' | 'studio' | 'cellar' | 'attic' | 'loft'
  | 'entryway' | 'other';

const ROOM_LABELS: Record<SupportedLang, Record<RoomKey, string>> = {
  it: {
    living_room: 'Soggiorno',
    kitchen: 'Cucina',
    bedroom: 'Camera',
    bathroom: 'Bagno',
    office: 'Studio',
    laundry: 'Lavanderia',
    garage: 'Garage',
    hallway: 'Corridoio',
    dining: 'Sala da pranzo',
    dining_room: 'Sala da pranzo',
    kids_room: 'Cameretta',
    storage: 'Ripostiglio',
    balcony: 'Balcone',
    terrace: 'Terrazza',
    garden: 'Giardino',
    studio: 'Studio',
    cellar: 'Cantina',
    attic: 'Mansarda',
    loft: 'Solaio',
    entryway: 'Ingresso',
    other: 'Stanza',
  },
  en: {
    living_room: 'Living Room',
    kitchen: 'Kitchen',
    bedroom: 'Bedroom',
    bathroom: 'Bathroom',
    office: 'Office',
    laundry: 'Laundry',
    garage: 'Garage',
    hallway: 'Hallway',
    dining: 'Dining Room',
    dining_room: 'Dining Room',
    kids_room: 'Kids Room',
    storage: 'Storage',
    balcony: 'Balcony',
    terrace: 'Terrace',
    garden: 'Garden',
    studio: 'Studio',
    cellar: 'Cellar',
    attic: 'Attic',
    loft: 'Loft',
    entryway: 'Entryway',
    other: 'Room',
  },
};

// Build the "foreign-label → preset-key" lookup once at module load.
// We only need to detect labels in languages OTHER than the current UI
// language (the ones that could leak from the DB raw `name`), so we
// collect ALL known labels across all supported languages.
const ROOM_LABEL_TO_KEY: Map<string, RoomKey> = (() => {
  const m = new Map<string, RoomKey>();
  for (const lang of Object.keys(ROOM_LABELS) as SupportedLang[]) {
    const table = ROOM_LABELS[lang];
    for (const [k, label] of Object.entries(table)) {
      m.set(label.toLowerCase(), k as RoomKey);
    }
  }
  return m;
})();

// Sort labels longest-first so "Living Room" is matched before "Room".
const ROOM_LABEL_PATTERN_SOURCE = Array.from(ROOM_LABEL_TO_KEY.keys())
  .sort((a, b) => b.length - a.length)
  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

const ROOM_WORD_RE = new RegExp(
  `(^|[^\\w])(${ROOM_LABEL_PATTERN_SOURCE})((?:\\s+\\d+)?)(?=[\\s.,;:!?)\\]'"]|$)`,
  'gi',
);

export function localizeInlineRoomNames(text: string, lang: SupportedLang): string {
  if (!text) return text;
  return text.replace(ROOM_WORD_RE, (_m, pre, label, suffix) => {
    const key = ROOM_LABEL_TO_KEY.get(String(label).toLowerCase());
    if (!key) return `${pre}${label}${suffix}`;
    const localized = ROOM_LABELS[lang][key] || label;
    // If the localized label is identical to the matched label (same
    // language, same casing), return the original untouched to preserve
    // user-visible casing exactly as the backend emitted it.
    if (localized.toLowerCase() === String(label).toLowerCase()) {
      return `${pre}${label}${suffix}`;
    }
    return `${pre}${localized}${suffix}`;
  });
}

export type SanitizeOptions = {
  lang?: string | null;
  categoryKey?: string | null;
  tokenFallbacks?: Record<string, string>;
};

export function sanitizePresentationText(
  input: string | null | undefined,
  opts: SanitizeOptions = {},
): string {
  if (!input) return '';
  const lang = normalizeLang(opts.lang);
  const catSubject = applianceCategoryLabel(opts.categoryKey, lang, 'subject');
  const catNoun = applianceCategoryLabel(opts.categoryKey, lang, 'noun');

  let out = String(input);

  // 0. DYNAMIC EN → IT (Jun 2026) — some backend-produced strings embed
  //    preset task/appliance labels that were stored in English at
  //    onboarding time (e.g. "Hai qualche minuto? Empty & wash robot
  //    dust bin si fa in fretta."). We cannot modify the DB, so we
  //    translate the leaked English fragments in the presentation
  //    layer BEFORE every downstream cleanup. The helper is a no-op
  //    when the UI is English (nothing to translate) and when nothing
  //    in `out` matches a known preset label (safe pass-through).
  out = localizeDynamicText(out);

  // 1. Mustache tokens that leaked through i18n.
  out = out.replace(MUSTACHE_RE, (_m, name) => {
    const key = String(name || '').toLowerCase();
    if (opts.tokenFallbacks && key in opts.tokenFallbacks) return opts.tokenFallbacks[key];
    if (key === 'category') return catSubject;
    if (key === 'appliance' || key === 'appliance_name') return catNoun;
    if (key === 'headline' || key === 'sub' || key === 'ai_title' || key === 'ai_body') return '';
    // Count-like tokens — stripping them produces "{{count}} overdue" →
    // " overdue". The subsequent whitespace cleanup will normalize it.
    if (key === 'count' || key.endsWith('_count')) return '';
    return '';
  });

  // 2. Raw slug leaks (e.g. "ac", "robot_vacuum", "washer").
  //    Replace with the localized noun, preserving the leading
  //    boundary char we captured.
  out = out.replace(SLUG_WORD_RE, (_m, pre, slug) => `${pre}${applianceCategoryLabel(slug, lang, 'noun')}`);

  // 2b. Strip the "<noun> <digit(s)>" index pattern that legacy backend
  //     writes used to produce (e.g. "ac 1" rendered via the generic
  //     body template, "washer 2"). We only strip the trailing index
  //     when the preceding token (or multi-word phrase) is a localized
  //     noun from our map — never for arbitrary text that happens to
  //     end in a digit. Longest match first so "washing machine 2"
  //     collapses to "washing machine" and NOT "washing machine" with
  //     "machine 2" partially-stripped.
  //
  //     CRASH FIX (Jun 2026, P0) — regex objects are precompiled at
  //     module load (see NOUN_INDEX_REGEX_BY_LANG). We used to allocate
  //     ~55 RegExp objects every time this function ran, which, during
  //     a Home Intelligence cinematic, happened dozens of times per
  //     activation and crashed Hermes GCScope on real iPhone builds.
  //     Allocation count in the hot path is now ZERO.
  for (const { noun, re } of NOUN_INDEX_REGEX_BY_LANG[lang]) {
    out = out.replace(re, (_m, pre) => `${pre}${noun}`);
  }

  // 2c. Localize inline ROOM NAMES embedded in backend-emitted sentences
  //     ("…in Living Room." → "…in Soggiorno."). The backend stores room
  //     names using the preset default label at the time of creation,
  //     which for IT users with EN defaults produces "Living Room" / etc.
  //     The brief (section 14 — "LIVING ROOM" bug) requires localization
  //     at presentation time without touching the DB.
  //
  //     We ONLY rewrite room names that match the KNOWN defaults for a
  //     language different from the current UI. Custom user names are
  //     preserved verbatim because they will NOT match any entry in the
  //     ROOM_DEFAULTS_BY_LANG table. Numeric suffixes ("Living Room 2")
  //     are preserved.
  out = localizeInlineRoomNames(out, lang);

  // 3. Whitespace / punctuation normalization.
  out = out
    .replace(/[ \t]+\./g, '.')
    .replace(/[ \t]+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,:;.]+/, '')
    .trim();

  return out;
}

/**
 * sanitizeInsightCopy — convenience wrapper used by the Hero and the
 * Presence to clean the (title, body) pair of a `HomeInsight` before
 * rendering, using the insight's own `body_vars` for context.
 *
 * `fallbacks` is applied ONLY when the sanitized output is empty, so
 * valid content is never overridden. The caller is expected to pass
 * copy that is already i18n'd (via `t(...)`) — this function does NOT
 * perform translation on its own.
 */
export function sanitizeInsightCopy(args: {
  title?: string | null;
  body?: string | null;
  body_vars?: Record<string, any> | null;
  lang?: string | null;
  fallbacks?: { title?: string; body?: string };
}): { title: string; body: string } {
  const bv = args.body_vars || {};
  const categoryKey = (bv.category_key || bv.category || '') as string;
  // We only use `category_key` as a slug hint. If `body_vars.category`
  // already looks like a localized phrase (e.g. "del tuo climatizzatore")
  // we keep it as-is; otherwise we treat it as a slug.
  const looksLikeSlug = /^[a-z0-9_]+$/i.test(categoryKey || '');
  const slugHint = looksLikeSlug ? categoryKey : '';

  const tokenFallbacks: Record<string, string> = {};
  if (typeof bv.headline === 'string' && bv.headline.trim()) tokenFallbacks['headline'] = String(bv.headline);
  if (typeof bv.sub === 'string' && bv.sub.trim()) tokenFallbacks['sub'] = String(bv.sub);
  if (typeof bv.ai_title === 'string' && bv.ai_title.trim()) tokenFallbacks['ai_title'] = String(bv.ai_title);
  if (typeof bv.ai_body === 'string' && bv.ai_body.trim()) tokenFallbacks['ai_body'] = String(bv.ai_body);
  if (typeof bv.task_name === 'string' && bv.task_name.trim()) tokenFallbacks['task_name'] = String(bv.task_name);

  const title = sanitizePresentationText(args.title, {
    lang: args.lang, categoryKey: slugHint, tokenFallbacks,
  });
  const body = sanitizePresentationText(args.body, {
    lang: args.lang, categoryKey: slugHint, tokenFallbacks,
  });

  return {
    title: title || (args.fallbacks?.title || ''),
    body: body || (args.fallbacks?.body || ''),
  };
}
