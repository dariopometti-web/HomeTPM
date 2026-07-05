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

export const SUPPORTED_LANGS = ['en', 'it', 'de', 'fr', 'es', 'pt'] as const;
export type SupportedLang = typeof SUPPORTED_LANGS[number];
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

export async function initI18n(): Promise<void> {
  let stored: string | null = null;
  try { stored = await storage.getItem(LANG_STORAGE_KEY); } catch {}
  const lng = (stored && SUPPORTED_LANGS.includes(stored as SupportedLang)) ? stored : detectDeviceLang();
  await i18n.use(initReactI18next).init({
    resources,
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    returnNull: false,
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
