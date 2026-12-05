import { currentLang, useTranslator, type Translations } from './languages';

/**
 * Professor's Eye's labels in the page language (the menu in the header; lib/languages.tsx, shared with Sablemetrics, has
 * the languages, their flags and the chosen one). Translated so far: the app's frame (the tabs and page headings);
 * the rest falls back to English. The tool names are the ones Sablemetrics used when these tools lived there.
 */
export const STRINGS: Record<string, Translations> = {
  'Results Log': {
    es: 'Registro de resultados',
    fr: 'Journal des résultats',
    de: 'Ergebnisprotokoll',
    it: 'Registro dei risultati',
    ja: '結果ログ',
    ko: '결과 기록',
    'zh-Hant': '結果記錄',
    'zh-Hans': '结果记录',
  },
  'Match Recorder': {
    es: 'Grabador de partidas',
    fr: 'Enregistreur de matchs',
    de: 'Match-Rekorder',
    it: 'Registratore di partite',
    ja: '対戦レコーダー',
    ko: '대전 녹화기',
    'zh-Hant': '對戰錄影',
    'zh-Hans': '对战录像',
  },
  'Live Tutor': {
    es: 'Tutor en vivo',
    fr: 'Tuteur en direct',
    de: 'Live-Tutor',
    it: 'Tutor dal vivo',
    ja: 'ライブ指導',
    ko: '실시간 튜터',
    'zh-Hant': '即時指導',
    'zh-Hans': '实时指导',
  },
  'Match Viewer': {
    es: 'Visor de partidas',
    fr: 'Lecteur de matchs',
    de: 'Match-Viewer',
    it: 'Visualizzatore partite',
    ja: '対戦ビューアー',
    ko: '대전 뷰어',
    'zh-Hant': '對戰檢視器',
    'zh-Hans': '对战查看器',
  },
};

/** `t('Match Viewer')` → the label in the chosen language. */
export const useT = () => useTranslator(STRINGS);

/**
 * A label in the chosen language outside a hook (`tr('Close')`; the shared components call it); anything that isn't a
 * string is returned as it is. Labels not translated here stay English.
 */
export function tr<T>(text: T): T {
  if (typeof text !== 'string') return text;
  const lang = currentLang();
  return (lang === 'en' ? text : (STRINGS[text]?.[lang] ?? text)) as T;
}

/** A sentence with values in it: `trf('{0} of {1} sets', [3, 7])` (shared components call it). */
export function trf(text: string, args: readonly unknown[]): string {
  return tr(text).replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? ''));
}
