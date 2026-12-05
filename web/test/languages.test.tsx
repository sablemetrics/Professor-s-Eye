import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LanguageSelect } from '../src/App';
import { STRINGS } from '../src/lib/i18n';
import { LANGUAGES, type Lang } from '../src/lib/languages';

describe('languages', () => {
  it("offers PokeAPI's languages (the same as Sablemetrics), each with its flag", () => {
    const html = renderToString(createElement(LanguageSelect));
    for (const l of LANGUAGES) expect(html).toContain(`>${l.flag} ${l.name}</option>`);
    expect(LANGUAGES.map((l) => l.code)).toEqual(['en', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-Hant', 'zh-Hans']);
  });

  it('has every tool name in every language', () => {
    for (const [text, row] of Object.entries(STRINGS))
      for (const l of LANGUAGES.slice(1)) expect(row[l.code as Exclude<Lang, 'en'>], `"${text}" in ${l.code}`).toBeTruthy();
  });
});
