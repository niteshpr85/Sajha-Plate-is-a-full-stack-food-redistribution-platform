import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import en from '@/i18n/en.json';
import hi from '@/i18n/hi.json';

type Language = 'en' | 'hi';
type Resource = typeof en;
type TranslationContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  largeText: boolean;
  setLargeText: (enabled: boolean) => void;
  simpleLanguage: boolean;
  setSimpleLanguage: (enabled: boolean) => void;
  t: (key: string, values?: Record<string, string | number>) => string;
};

const LANGUAGE_KEY = 'sajha-language';
const LARGE_TEXT_KEY = 'sajha-large-text';
const SIMPLE_LANGUAGE_KEY = 'sajha-simple-language';
const TranslationContext = createContext<TranslationContextValue | null>(null);

function storedBoolean(key: string) {
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function lookup(resource: Resource, key: string): unknown {
  return key.split('.').reduce<unknown>((value, segment) => {
    if (value && typeof value === 'object' && segment in value) {
      return (value as Record<string, unknown>)[segment];
    }
    return undefined;
  }, resource);
}

export function TranslationProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    try {
      return window.localStorage.getItem(LANGUAGE_KEY) === 'hi' ? 'hi' : 'en';
    } catch {
      return 'en';
    }
  });
  const [largeText, setLargeTextState] = useState(() => storedBoolean(LARGE_TEXT_KEY));
  const [simpleLanguage, setSimpleLanguageState] = useState(() => storedBoolean(SIMPLE_LANGUAGE_KEY));

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(LANGUAGE_KEY, next);
    } catch {
      // The selected language remains active for this page when storage is unavailable.
    }
  }, []);

  const setLargeText = useCallback((enabled: boolean) => {
    setLargeTextState(enabled);
    try {
      window.localStorage.setItem(LARGE_TEXT_KEY, String(enabled));
    } catch {
      // The preference remains active for this page when storage is unavailable.
    }
  }, []);

  const setSimpleLanguage = useCallback((enabled: boolean) => {
    setSimpleLanguageState(enabled);
    try {
      window.localStorage.setItem(SIMPLE_LANGUAGE_KEY, String(enabled));
    } catch {
      // The preference remains active for this page when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === 'hi' ? 'hi' : 'en';
    document.documentElement.dataset.textSize = largeText ? 'large' : 'normal';
    document.documentElement.dataset.simpleLanguage = String(simpleLanguage);
  }, [language, largeText, simpleLanguage]);

  const t = useCallback((key: string, values: Record<string, string | number> = {}) => {
    const activeResource = language === 'hi' ? hi : en;
    const simpleCopy = simpleLanguage ? lookup(activeResource, `simple.${key}`) : undefined;
    const translated = typeof simpleCopy === 'string' ? simpleCopy : lookup(activeResource, key);
    const englishFallback = lookup(en, key);
    const template = typeof translated === 'string'
      ? translated
      : typeof englishFallback === 'string'
        ? englishFallback
        : key;
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name] ?? `{{${name}}}`));
  }, [language, simpleLanguage]);

  const contextValue = useMemo(
    () => ({ language, setLanguage, largeText, setLargeText, simpleLanguage, setSimpleLanguage, t }),
    [language, setLanguage, largeText, setLargeText, simpleLanguage, setSimpleLanguage, t],
  );
  return <TranslationContext.Provider value={contextValue}>{children}</TranslationContext.Provider>;
}

export function useI18n() {
  const context = useContext(TranslationContext);
  if (!context) throw new Error('useI18n must be used within TranslationProvider');
  return context;
}
