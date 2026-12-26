import { describe, expect, it } from 'vitest';
import type { TutorGameLog } from '@sablemetrics/shared';
import { logText } from '../src/components/MatchScreen';

describe('Copy Log', () => {
  it('is the whole log as text, turns without events left out', () => {
    const log = {
      log: [
        { turn: 0, events: [{ type: 'switch_in', actor: 'Rillaboom', foe: false }] },
        { turn: 1, events: [{ type: 'move_used', actor: 'Rillaboom', foe: false, move: 'Wood Hammer' }, { type: 'hp', actor: 'Pelipper', foe: true, from: 100, hp: 40 }] },
        { turn: 2, events: [] },
      ],
      speed: [{ turn: 1, how: 'moves', order: [{ actor: 'Rillaboom', foe: false }, { actor: 'Pelipper', foe: true }] }],
    } as unknown as TutorGameLog;
    expect(logText(log)).toBe(
      ['Leads', '  Rillaboom came in (100%)', '', 'Turn 1', '  Rillaboom (100%) used Wood Hammer', '    ↳ The opposing Pelipper lost 60% (40% left)', '  Speed: Rillaboom > the opposing Pelipper'].join('\n'),
    );
    expect(logText({ log: [] })).toBe('');
  });
});
