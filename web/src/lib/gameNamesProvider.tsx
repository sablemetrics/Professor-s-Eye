import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { GameNames } from '@sablemetrics/shared';
import { getJson } from './api';
import { useLang } from './languages';
import { setGameNames } from './gameNames';

/**
 * Loads the game's names for the page language (GET /api/names/:lang) into lib/gameNames.ts, and whatever else the
 * app needs for it (`prepare`: Sablemetrics' page text), then redraws the pages with them (the tree under it is drawn
 * afresh once they arrive; English needs none). Inside LanguageProvider.
 */
export function GameNamesProvider({ children, prepare }: { children: ReactNode; prepare?: (lang: string) => Promise<void> }) {
  const { lang } = useLang();
  const [shown, setShown] = useState<string>('en');
  useEffect(() => {
    let live = true;
    if (lang === 'en') {
      setGameNames(null);
      setShown('en');
      return;
    }
    Promise.all([getJson<GameNames>(`/api/names/${encodeURIComponent(lang)}`), prepare?.(lang).catch(() => undefined)])
      .then(([n]) => {
        if (!live) return;
        setGameNames(n);
        setShown(lang);
      })
      .catch(() => {
        if (!live) return;
        setGameNames(null); // offline or an older server: English names
        setShown(`${lang}:none`);
      });
    return () => {
      live = false;
    };
  }, [lang]);
  return <Fragment key={shown}>{children}</Fragment>;
}
