import { describe, expect, it } from 'vitest';
import { overlayOf } from '../src/routes/tutor';

describe('stream overlay', () => {
  it('shows each side’s Pokémon in play with their HP as read, and how many are left', () => {
    const o = overlayOf({
      phase: 'battle',
      turn: 3,
      opponent: 'Rival',
      preview: { you: ['Incineroar', ''], foe: ['Gardevoir'] },
      sides: {
        you: { active: ['Incineroar', 'Rillaboom'], fainted: [], seen: { Incineroar: { hp: 62 }, Rillaboom: { hp: null } } },
        foe: { active: ['Gardevoir'], fainted: ['Hatterene'], seen: { Gardevoir: { hp: 15 }, Hatterene: { hp: 0 } } },
      },
      log: [{ secret: 'not passed on' }],
    });
    expect(o).toEqual({
      phase: 'battle',
      turn: 3,
      opponent: 'Rival',
      preview: { you: ['Incineroar'], foe: ['Gardevoir'] },
      you: { active: [{ name: 'Incineroar', hp: 62 }, { name: 'Rillaboom', hp: null }], seen: 2, fainted: 0 },
      foe: { active: [{ name: 'Gardevoir', hp: 15 }], seen: 2, fainted: 1 },
    });
  });
});
