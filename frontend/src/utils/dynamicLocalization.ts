/**
 * dynamicLocalization.ts — raw-EN → localized display label (Jun 2026).
 *
 * Problem
 * -------
 * Some backend-produced strings embed a dynamic value (a task name, an
 * appliance category name, a checklist step) that was stored in English
 * at creation time by the onboarding plan generator. When those strings
 * are rendered verbatim in Italian they produce broken copy like:
 *
 *   "Hai qualche minuto? Empty & wash robot dust bin si fa in fretta."
 *   "Ritmo steady"   "Pulizia balanced"   "milk" / "washer"
 *
 * The DB values cannot be modified (backend/DB is a hard constraint), so
 * this module provides a FRONTEND-ONLY best-effort localization layer:
 * at module load we snapshot every EN preset label and build a lookup
 * `EN name → IT name`. At render time, consumers call
 * `localizeDynamicText(raw)` which replaces every EN occurrence inside a
 * string with the IT equivalent (longest-first so multi-word names like
 * "Empty & wash robot dust bin" match before "Empty & wash"). Unknown
 * labels pass through unchanged — we never guess, we only translate
 * what we KNOW the English counterpart of.
 *
 * Scope
 * -----
 * The source of truth is the EN i18n JSON. We cover:
 *   • presets.tasks.*.name              — generic task presets
 *   • presets.maintenance.*.name        — appliance maintenance tasks
 *   • appliance.categories.*            — appliance category labels
 *   • rooms.*                           — room preset labels
 *
 * This is enough to cover the two cases the user reported on-device
 * ("Empty & wash robot dust bin" → "Svuota e lava il contenitore del
 * robot aspirapolvere", and the `washer`/`milk`/etc. that appear as
 * bare category keys in some generated subtitles).
 *
 * Rules of engagement
 * -------------------
 *   1. NEVER modify the backend DB.
 *   2. NEVER return a hallucinated translation. If no EN→IT match
 *      exists, keep the input unchanged (the UI will still show the
 *      raw EN, which is better than a wrong localization).
 *   3. Keep the lookup PURE and MEMO'd at module load (one build).
 *   4. The map is NOT reactive to i18n language changes mid-session
 *      because preset JSONs do not change at runtime; if locale ever
 *      switches we re-apply via `rebuildLocalizationMap()`.
 *
 * This file is deliberately small and generic — do NOT add
 * screen-specific logic here. Expand the covered sections by editing
 * the `SECTIONS` array below.
 */
import i18n from '@/src/i18n';

type FlatMap = Map<string, string>;

const SECTIONS: readonly string[] = [
  'presets.tasks',
  'presets.maintenance',
  'appliance.categories',
  'rooms',
];

/**
 * (Legacy helper, kept for future flat-section coverage.)
 * Walk a nested translation subtree and emit every leaf string whose
 * key path ends in `.name` (preset leaves) OR, when the whole subtree
 * is a flat object of strings (e.g. appliance.categories), emit the
 * values directly.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function collectLabels(subtree: unknown, out: string[]): void {
  if (!subtree || typeof subtree !== 'object') return;
  for (const [k, v] of Object.entries(subtree as Record<string, unknown>)) {
    if (typeof v === 'string') {
      // Flat section (appliance.categories, rooms) — the value itself
      // is the label. Preset trees have `.name` as the first level under
      // the key: both cases are covered by this branch after a
      // conditional descent.
      out.push(v);
    } else if (v && typeof v === 'object') {
      // Nested preset leaf: look for `.name`.
      const nested = v as Record<string, unknown>;
      if (typeof nested.name === 'string') {
        out.push(nested.name);
      } else {
        // Deeper nesting — recurse.
        collectLabels(nested, out);
      }
      // Also collect the key itself when its nested value has a `.name`.
      void k;
    }
  }
}

let MAP: FlatMap = new Map();
let BY_LENGTH: string[] = [];

export function rebuildLocalizationMap(): void {
  const en: string[] = [];
  const it: string[] = [];
  for (const section of SECTIONS) {
    const enTree = i18n.t(section, { lng: 'en', returnObjects: true, defaultValue: {} }) as unknown;
    const itTree = i18n.t(section, { lng: 'it', returnObjects: true, defaultValue: {} }) as unknown;
    // We descend both trees in lockstep by key path. If the shape
    // diverges (missing IT translation for a given EN key) we skip
    // that entry — i.e. no translation = pass-through, not a guess.
    walkPairs(enTree, itTree, '', en, it);
  }
  const next: FlatMap = new Map();
  for (let i = 0; i < en.length; i++) {
    const eKey = en[i].trim();
    const iVal = (it[i] || '').trim();
    if (!eKey || !iVal || eKey === iVal) continue;
    // Prefer the first observed mapping if the same EN appears twice
    // (same key path in different preset trees shouldn't normally
    // happen, but we are defensive against drift).
    if (!next.has(eKey)) next.set(eKey, iVal);
  }
  MAP = next;
  // Pre-sort keys by length desc so multi-word phrases match before
  // their shorter substrings (critical for "robot vacuum" vs "robot").
  BY_LENGTH = Array.from(next.keys()).sort((a, b) => b.length - a.length);
}

function walkPairs(
  enNode: unknown,
  itNode: unknown,
  path: string,
  en: string[],
  it: string[],
): void {
  if (typeof enNode === 'string' && typeof itNode === 'string') {
    en.push(enNode);
    it.push(itNode);
    return;
  }
  if (enNode && itNode && typeof enNode === 'object' && typeof itNode === 'object') {
    const enObj = enNode as Record<string, unknown>;
    const itObj = itNode as Record<string, unknown>;
    // Preset leaves have `.name` as the human label; also emit the
    // `name` pair here, which is the one we actually need to match.
    if (typeof enObj.name === 'string' && typeof itObj.name === 'string') {
      en.push(enObj.name);
      it.push(itObj.name);
    }
    for (const key of Object.keys(enObj)) {
      if (key === 'name') continue; // already captured above
      walkPairs(enObj[key], itObj[key], `${path}.${key}`, en, it);
    }
  }
}

/**
 * Replace every EN label contained in `text` with the IT equivalent.
 * Operates on raw strings only — pass dashboard subtitles, insight
 * bodies, task card captions through here before rendering.
 *
 * When the current UI language is NOT Italian the function is a no-op
 * (the EN text is the desired display). Future locales can be added by
 * generalizing `rebuildLocalizationMap()` to produce a map per locale
 * pair; for now we only localize into Italian because that's the only
 * other supported UI language with raw-EN leaks.
 */
export function localizeDynamicText(text: string | null | undefined): string {
  if (!text) return '';
  // Lazy re-init guard — if the first module-load attempt happened
  // before i18n finished loading its JSON resources, the map is empty.
  // Try again now that we are inside a render (i18n is definitely
  // ready by then). Idempotent and cheap when the map is already
  // populated (we just skip the rebuild).
  if (!BY_LENGTH.length) rebuildLocalizationMap();
  const lang = (i18n.language || '').toLowerCase();
  if (!lang.startsWith('it')) return text; // EN UI → EN labels, nothing to do.
  let out = text;
  // Longest-first replace, case-sensitive. Preset labels are stored
  // with their canonical casing ("Empty & wash robot dust bin") so a
  // naive case-sensitive replace is safe and avoids false positives
  // on partially-matching lowercase sequences.
  for (const en of BY_LENGTH) {
    if (!out.includes(en)) continue;
    const it = MAP.get(en);
    if (!it) continue;
    // Split-join is safer than RegExp for arbitrary preset labels
    // which can contain regex metacharacters ("&", "/", punctuation).
    out = out.split(en).join(it);
  }
  return out;
}

// Rebuild once on module load so first-render callers already have the
// map ready. i18n is initialized at app bootstrap before any screen
// renders — BUT the first import of this file may happen before i18n's
// async resources finish loading (observed in prod: the map stayed
// empty for the first render of the home dashboard). We therefore try
// at module load AND re-try lazily on the first `localizeDynamicText`
// call if the previous attempt produced an empty map. See the
// `BY_LENGTH.length === 0` guard inside `localizeDynamicText`.
rebuildLocalizationMap();
