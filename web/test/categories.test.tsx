import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CategoryPicker, EVERY } from '../src/components/Categories';

const options = (html: string) => [...html.matchAll(/<option value="([^"]*)"( selected="")?>([^<]*)/g)].map((m) => `${m[2] ? '*' : ''}${m[3]}`);
const picker = (value: string | null, every = false) =>
  options(renderToStaticMarkup(<CategoryPicker label="Category" names={['Ladder', 'Tournament XYZ']} value={value} every={every} onPick={() => {}} />));

describe('category menu', () => {
  it('has Default, your categories and a way to add one', () => {
    expect(picker(null)).toEqual(['*Default', 'Ladder', 'Tournament XYZ', 'New category…']);
    expect(picker('Tournament XYZ')).toEqual(['Default', 'Ladder', '*Tournament XYZ', 'New category…']);
  });
  it('as a filter: all of them, or one', () => {
    expect(picker(EVERY, true)).toEqual(['*All categories', 'Default', 'Ladder', 'Tournament XYZ']);
    expect(picker(null, true)).toEqual(['All categories', '*Default', 'Ladder', 'Tournament XYZ']);
  });
});
