import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';
import { storage } from '@/src/utils/storage';

import en from './locales/en.json';
import it from './locales/it.json';
import de from './locales/de.json';
import fr from './locales/fr.json';
import es from './locales/es.json';
import pt from './locales/pt.json';

// SUPPORTED_LANGS is the full list of translation files bundled with
// the app — used by i18next as `resources`. It stays complete so any
// legacy stored preference (e.g. "de" from a previous release) still
// resolves.
export const SUPPORTED_LANGS = ['en', 'it', 'de', 'fr', 'es', 'pt'] as const;
export type SupportedLang = typeof SUPPORTED_LANGS[number];
// COMPLETE_LANGS is the subset that ships at 100% coverage — the
// language selector on Settings only exposes these to avoid a broken
// mixed-language UI. Others fall back to English automatically via
// i18next's `fallbackLng`. Keep this list in sync with i18n_audit.py.
export const COMPLETE_LANGS = ['en', 'it'] as const;
export type CompleteLang = typeof COMPLETE_LANGS[number];
export const LANG_STORAGE_KEY = 'homeflow.language';

const resources = {
  en: { translation: en },
  it: { translation: it },
  de: { translation: de },
  fr: { translation: fr },
  es: { translation: es },
  pt: { translation: pt },
} as const;

function detectDeviceLang(): SupportedLang {
  try {
    const locales = Localization.getLocales();
    for (const l of locales) {
      const code = (l.languageCode || '').toLowerCase();
      if (SUPPORTED_LANGS.includes(code as SupportedLang)) return code as SupportedLang;
    }
  } catch {}
  return 'en';
}

/**
 * Public-web default (Nov 2026): the marketing pages at /, /support, /privacy,
 * /terms should render in Italian by default when no stored preference exists
 * — the primary audience is Italian speakers. On native and on subsequent
 * visits (with a stored language) the normal detection kicks in.
 */
function isWebRuntime(): boolean {
  try {
    // React Native web sets Platform.OS === 'web'; we can't import Platform
    // here without a circular dep, so probe the DOM instead.
    return typeof document !== 'undefined' && typeof window !== 'undefined';
  } catch { return false; }
}

export async function initI18n(): Promise<void> {
  let stored: string | null = null;
  try { stored = await storage.getItem<string>(LANG_STORAGE_KEY, ''); } catch {}
  // Priority: stored user choice > web-marketing default (Italian) > device locale.
  let lng: SupportedLang;
  if (stored && SUPPORTED_LANGS.includes(stored as SupportedLang)) {
    lng = stored as SupportedLang;
  } else if (isWebRuntime()) {
    // Public marketing website default is Italian.
    lng = 'it';
  } else {
    lng = detectDeviceLang();
  }
  await i18n.use(initReactI18next).init({
    resources,
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
    // If a key is truly missing from BOTH the current language AND
    // English, do not surface the raw dotted path to the user.
    // Return an empty string instead — the caller can decide to hide
    // the row via a `? ` conditional. This prevents artefacts like
    // "appliance.every_n_days" ever appearing in production copy.
    parseMissingKeyHandler: (key: string, defaultValue?: string) => {
      if (typeof defaultValue === 'string' && defaultValue.length > 0) return defaultValue;
      if (__DEV__) {
        // Loud in dev so we notice missing strings during QA…
        // eslint-disable-next-line no-console
        console.warn('[i18n] missing key:', key);
      }
      // …silent in production.
      return '';
    },
    saveMissing: false,
    compatibilityJSON: 'v4',
  });
}

export async function setLanguage(lang: SupportedLang | 'system'): Promise<void> {
  if (lang === 'system') {
    await storage.removeItem(LANG_STORAGE_KEY);
    await i18n.changeLanguage(detectDeviceLang());
    return;
  }
  await storage.setItem(LANG_STORAGE_KEY, lang);
  await i18n.changeLanguage(lang);
}

export async function getStoredLangPreference(): Promise<'system' | SupportedLang> {
  try {
    const stored = await storage.getItem<string>(LANG_STORAGE_KEY, '');
    if (stored && SUPPORTED_LANGS.includes(stored as SupportedLang)) return stored as SupportedLang;
  } catch {}
  return 'system';
}

export default i18n;
