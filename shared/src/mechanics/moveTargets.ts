/**
 * Who a move hits in a Doubles battle, for the move page's 2×2 picture (two opponents above, you and your ally
 * below), and whether Protect stops it. Read from the move's imported `target` (targetKind.ts) and its `protect`
 * flag (moveTags.blockedByProtect: the flag, with the data's known misses corrected).
 */
import { BY_USER_TYPE, TARGET_FORMS, aimsAtAlly, blockedByProtect } from './moveTags';
import { targetKind, type TargetKind } from './targetKind';

export type TargetCell = 'hit' | 'or' | null;
export interface MoveTargets {
  kind: TargetKind | 'one-target';
  /** 'hit' = always hit; 'or' = one of the 'or' cells (the player's pick, or random). */
  cells: { foeL: TargetCell; foeR: TargetCell; user: TargetCell; ally: TargetCell };
  /** Whether it goes through Protect, per side it hits; absent where Protect doesn't matter (field, side, self). */
  throughProtect: { foes?: boolean; ally?: boolean; target?: boolean };
  /** A 'one-target' move is drawn on the ally (its intent: Decorate, Heal Pulse), not a foe (Pollen Puff). */
  forAlly?: boolean;
}

const C = (foeL: TargetCell, foeR: TargetCell, user: TargetCell, ally: TargetCell) => ({ foeL, foeR, user, ally });

/**
 * `name` / `allyHeal`: a single-target move meant for the ally (moveTags.aimsAtAlly: Decorate) or one that heals it
 * (Pollen Puff) is 'one-target' (either side), drawn on the ally when that's its intent.
 */
export function moveTargets(m: { name?: string; target: string | null; category: string; flags: string[]; allyHeal?: number | null }): MoveTargets | null {
  const base = targetKind(m.target, m.category);
  if (!base) return null;
  let kind: MoveTargets['kind'] = base;
  const forAlly = !!m.name && aimsAtAlly(m.name);
  const single = /^selected/i.test(m.target ?? '');
  if (kind === 'one-foe' && single && (forAlly || m.allyHeal != null)) kind = 'one-target';
  const cells = {
    'one-foe': C('hit', null, null, null),
    'one-target': forAlly ? C(null, null, null, 'hit') : C('hit', null, null, null),
    'random-foe': C('or', 'or', null, null),
    'both-foes': C('hit', 'hit', null, null),
    'foe-side': C('hit', 'hit', null, null),
    'foes-and-ally': C('hit', 'hit', null, 'hit'),
    everyone: C('hit', 'hit', 'hit', 'hit'),
    field: C('hit', 'hit', 'hit', 'hit'),
    'your-side': C(null, null, 'hit', 'hit'),
    ally: C(null, null, null, 'hit'),
    self: C(null, null, 'hit', null),
    'self-or-ally': C(null, null, 'or', 'or'),
  }[kind];
  // Protect matters only for a move aimed at Pokémon other than the user (not the field or a side's conditions).
  const through = !blockedByProtect(m.name ?? '', m.flags);
  const aimed = kind !== 'field' && kind !== 'foe-side' && kind !== 'self' && kind !== 'your-side';
  const sideMove = kind === 'your-side' && /^ally$/i.test(m.target ?? '');
  const throughProtect: MoveTargets['throughProtect'] = {};
  if (kind === 'one-target') throughProtect.target = through; // the ally's Protect or a foe's: the same flag
  else {
    if (aimed && (cells.foeL || cells.foeR)) throughProtect.foes = through;
    if ((aimed || (kind === 'your-side' && !sideMove)) && cells.ally) throughProtect.ally = through;
  }
  return { kind, cells, throughProtect, ...(kind === 'one-target' ? { forAlly } : {}) };
}

/** One way a move can play out: when (a key the page words; null for a move with one form), and who it hits. */
export interface MoveTargetForm {
  when: string | null;
  /** The type a `userType` / `otherUser` form is about (Curse: Ghost). */
  type?: string;
  targets: MoveTargets;
}

/**
 * Every form of a move whose targets change (moveTags.BY_USER_TYPE: Curse by the user's type; TARGET_FORMS: Expanding
 * Force in Psychic Terrain, Dragon Darts with one foe or two, Pollen Puff on a foe or the ally); one for any other move.
 */
export function moveTargetForms(m: Parameters<typeof moveTargets>[0]): MoveTargetForm[] {
  const name = m.name ?? '';
  const form = (target: string) => moveTargets({ ...m, target, allyHeal: null });
  const split = BY_USER_TYPE[name];
  const listed = TARGET_FORMS[name];
  const out: MoveTargetForm[] = split
    ? [
        { when: 'userType', type: split.type, targets: form(split.target)! },
        { when: 'otherUser', type: split.type, targets: form(split.other.target)! },
      ]
    : listed
      ? listed.map((f) => ({ when: f.when, targets: form(f.target)! }))
      : [];
  if (out.length && out.every((f) => f.targets)) return out;
  const one = moveTargets(m);
  return one ? [{ when: null, targets: one }] : [];
}
