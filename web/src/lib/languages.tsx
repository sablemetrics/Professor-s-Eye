import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { load, save } from './storage';

/**
 * The page languages and the "Select Language" menu, shared by the Sablemetrics apps (Professor's Eye syncs this file);
 * each app keeps its own translated labels (Sablemetrics: lib/i18n.tsx). The languages are the ones PokeAPI has
 * official game names in, so the game's own names can follow the same choice. Portuguese isn't one (PokeAPI has
 * no Portuguese names). Each has its flag beside it in the menu (Traditional Chinese: Taiwan's; Simplified: China's).
 * Saved per browser; the first visit takes the browser's language when it's one of these, else English.
 */
export const LANGUAGES = [
  { code: 'en', name: 'English', flag: '🇺🇸' },
  { code: 'es', name: 'Español', flag: '🇪🇸' },
  { code: 'fr', name: 'Français', flag: '🇫🇷' },
  { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
  { code: 'it', name: 'Italiano', flag: '🇮🇹' },
  { code: 'ja', name: '日本語', flag: '🇯🇵' },
  { code: 'ko', name: '한국어', flag: '🇰🇷' },
  { code: 'zh-Hant', name: '繁體中文', flag: '🇹🇼' },
  { code: 'zh-Hans', name: '简体中文', flag: '🇨🇳' },
] as const;
export type Lang = (typeof LANGUAGES)[number]['code'];
/** A label's translations, by language (English is the label itself). */
export type Translations = Partial<Record<Exclude<Lang, 'en'>, string>>;

const CODES = LANGUAGES.map((l) => l.code) as readonly string[];
const LANG_KEY = 'sablemetrics.lang';

/** A browser language tag ("de-AT", "zh-TW", "zh-Hans-CN") → one of ours, else null. */
export function langOf(tag: string): Lang | null {
  const t = tag.toLowerCase();
  if (t.startsWith('zh')) return /hant|-tw|-hk|-mo/.test(t) ? 'zh-Hant' : 'zh-Hans';
  const two = t.slice(0, 2);
  return CODES.includes(two) ? (two as Lang) : null;
}

function initialLang(): Lang {
  const saved = load(LANG_KEY);
  if (typeof saved === 'string' && CODES.includes(saved)) return saved as Lang;
  return (typeof navigator !== 'undefined' && langOf(navigator.language || '')) || 'en';
}

// The chosen language as a plain value too, for text translated outside a component's hooks (lib/i18n.tsx tr()). Set
// as the provider draws, before anything under it; the pages are drawn afresh when it changes (lib/gameNamesProvider.tsx).
let current: Lang = 'en';
export const currentLang = (): Lang => current;

const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: 'en', setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  current = lang;
  useEffect(() => {
    save(LANG_KEY, lang);
    if (typeof document !== 'undefined') document.documentElement.lang = lang;
  }, [lang]);
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

/** The chosen language and setter. */
export const useLang = () => useContext(LangContext);

/** A `t()` for an app's own table of labels: the label in the chosen language, else the English text. */
export function useTranslator(strings: Record<string, Translations>): (text: string) => string {
  const { lang } = useContext(LangContext);
  return (text) => (lang === 'en' ? text : (strings[text]?.[lang] ?? text));
}

/** The menu's own label, in every language. */
const SELECT_LANGUAGE: Translations = {
  es: 'Seleccionar idioma',
  fr: 'Choisir la langue',
  de: 'Sprache wählen',
  it: 'Seleziona lingua',
  ja: '言語を選択',
  ko: '언어 선택',
  'zh-Hant': '選擇語言',
  'zh-Hans': '选择语言',
};

/** The language menu: each language by its own name, with its flag. */
export function LanguageOptions() {
  return (
    <>
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>
          {`${l.flag} ${l.name}`}
        </option>
      ))}
    </>
  );
}

/** "Select Language" in the chosen language. */
export function useSelectLanguageLabel(): string {
  const { lang } = useLang();
  return lang === 'en' ? 'Select Language' : (SELECT_LANGUAGE[lang] ?? 'Select Language');
}
