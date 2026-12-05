import type { TutorEvent } from '@sablemetrics/shared';

/**
 * A recorded match's turn log as sentences (Match Recorder / Live Tutor): each Pokémon's HP after
 * its name when it acts ("Rillaboom (49%) used Wood Hammer"), the damage each move did, and causes
 * linked to their effects ("Rillaboom's Grassy Surge set up Grassy Terrain", "Gholdengo lost 10% of
 * its HP to its Life Orb (90%)", "Grassy Terrain restored 6% of Rillaboom's HP (86%)").
 *
 * The HP comes from the HP boxes the game shows (sim/tutor: "hp" events {from, hp} and each turn's
 * starting `hp`); a change is linked to the text beside it (recoil, Life Orb, a berry, healing) or
 * else counts as the damage of the move before it.
 *
 * ponytail: a hit is credited to the last move used, so a spread move's damage and a later residual
 * in the same run of HP changes are told apart only by the game's text. Upgrade path: the move's
 * targets from its animation.
 */
export type Side = 'you' | 'foe';
export interface Line {
  text: string;
  /** Whose action it is (colours the line); null for the battle itself (a forfeit). */
  side: Side | null;
  /** Part of the line above (a move's damage to one target). */
  sub?: boolean;
}

type Turn = { turn: number; events: TutorEvent[]; hp?: Record<string, number> };

const TERRAIN: [RegExp, string][] = [
  [/grass/i, 'Grassy Terrain'],
  [/electric/i, 'Electric Terrain'],
  [/mist/i, 'Misty Terrain'],
  [/weird|psychic/i, 'Psychic Terrain'],
];
const WEATHER: [RegExp, string][] = [
  [/rain/i, 'rain'],
  [/sun/i, 'harsh sunlight'],
  [/sand/i, 'a sandstorm'],
  [/snow/i, 'snow'],
];
const label = (table: [RegExp, string][], text: unknown) => table.find(([re]) => re.test(String(text)))?.[1] ?? String(text);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sideOf = (e: { foe?: unknown }): Side => (e.foe ? 'foe' : 'you');
const keyOf = (actor: unknown, foe: unknown) => `${foe ? 'foe' : 'you'}:${String(actor)}`;
const who = (actor: unknown, foe: unknown) => `${foe ? 'the opposing ' : ''}${String(actor)}`;
const pct = (x: number) => `${Math.round(x)}%`;
const STAGES: Record<number, string> = { 1: 'rose', 2: 'rose sharply', 3: 'rose drastically', [-1]: 'fell', [-2]: 'fell harshly', [-3]: 'fell severely' };
const CAUSES = new Set(['recoil', 'hp_lost', 'healed', 'item']);

export function narrate(log: Turn[]): Map<number, Line[]> {
  const out = new Map<number, Line[]>();
  const hp = new Map<string, number>();
  let terrain: { name: string; until: number } | null = null;
  for (const [ti, turn] of log.entries()) {
    for (const [k, v] of Object.entries(turn.hp ?? {})) hp.set(k, v);
    const ev = turn.events;
    const lines: Line[] = [];
    const at = (e: TutorEvent) => hp.get(keyOf(e.actor, e.foe)) ?? 100;
    const tag = (e: TutorEvent) => ` (${pct(at(e))})`;
    const same = (a: TutorEvent, b: TutorEvent) => a.actor === b.actor && !!a.foe === !!b.foe;

    // Link each HP change to the text beside it that says why (Life Orb: item, hp, hp_lost).
    const causeOf = new Map<number, number>();
    const hpOf = new Map<number, number>();
    const absorbed = new Set<number>();
    // Which side of its HP change each cause's text falls on, and which way the HP must go.
    const fits = (c: TutorEvent, j: number, e: TutorEvent, i: number) => {
      const down = Number(e.hp) < Number(e.from);
      if (c.type === 'item') return j < i && !/focus sash/i.test(String(c.item)) && down === /life orb/i.test(String(c.item));
      if (c.type === 'recoil') return j < i && down;
      if (c.type === 'hp_lost') return j > i && down;
      return c.type === 'healed' && !down;
    };
    ev.forEach((e, i) => {
      if (e.type !== 'hp') return;
      for (const d of [-1, 1, -2, 2]) {
        const j = i + d;
        const c = ev[j];
        if (c && CAUSES.has(c.type) && same(c, e) && !hpOf.has(j) && fits(c, j, e, i)) {
          causeOf.set(i, j);
          hpOf.set(j, i);
          return;
        }
      }
    });
    ev.forEach((e, i) => {
      if (e.type !== 'hp_lost') return;
      const item = ev.slice(Math.max(0, i - 3), i).findIndex((x) => x.type === 'item' && same(x, e));
      if (item >= 0) absorbed.add(i);
    });

    let mover: TutorEvent | null = null;
    const healCause = (e: TutorEvent, i: number) => {
      const before = ev.slice(Math.max(0, i - 2), i).find((x) => x.type === 'item' && same(x, e));
      if (before) return `${cap(who(e.actor, e.foe))}'s ${String(before.item)}`;
      return terrain && terrain.name === 'Grassy Terrain' && turn.turn <= terrain.until ? 'Grassy Terrain' : null;
    };
    const change = (i: number | undefined) => {
      if (i == null) return null;
      const h = ev[i]!;
      hp.set(keyOf(h.actor, h.foe), Number(h.hp));
      return Number(h.hp) - Number(h.from);
    };

    ev.forEach((e, i) => {
      if (causeOf.has(i) || absorbed.has(i)) return; // told with its cause
      const s = sideOf(e);
      const name = cap(who(e.actor, e.foe));
      const add = (text: string, side: Side | null = s, sub = false) => lines.push({ text: cap(text), side, ...(sub && { sub }) });
      switch (e.type) {
        case 'move_used': {
          mover = e;
          add(`${name}${tag(e)} used ${String(e.move)}`);
          const next = ev[i + 1];
          if (next && (next.type === 'terrain' || next.type === 'weather'))
            add(next.type === 'terrain' ? `set up ${label(TERRAIN, next.terrain)}` : `${label(WEATHER, next.weather)} began`, s, true);
          return;
        }
        case 'hp': {
          const d = change(i)!;
          const left = `${pct(Number(e.hp))} left`;
          if (d < 0 && mover && !same(mover, e)) {
            const eff = ev
              .slice(i + 1)
              .find((x) => x.type === 'effective' && String(x.actor).split(' and ').includes(String(e.actor)) && !!x.foe === !!e.foe);
            add(`${who(e.actor, e.foe)} lost ${pct(-d)} (${left})${eff ? `, ${String(eff.how)}` : ''}`, sideOf(mover), true);
          } else add(`${name} ${d < 0 ? 'lost' : 'restored'} ${pct(Math.abs(d))} of its HP (${pct(Number(e.hp))})`);
          return;
        }
        case 'recoil': {
          const d = change(hpOf.get(i));
          add(d == null ? `${name} was hurt by recoil` : `${name} lost ${pct(-d)} of its HP to recoil${tag(e)}`);
          return;
        }
        case 'hp_lost': {
          const d = change(hpOf.get(i));
          add(d == null ? `${name} lost some of its HP` : `${name} lost ${pct(-d)} of its HP${tag(e)}`);
          return;
        }
        case 'item': {
          const item = String(e.item);
          const d = change(hpOf.get(i));
          if (/focus sash/i.test(item)) add(`${name} hung on with its Focus Sash${tag(e)}`);
          else if (d != null && d < 0) add(`${name} lost ${pct(-d)} of its HP to its ${item}${tag(e)}`);
          else if (d != null) add(`${name}'s ${item} restored ${pct(d)} of its HP${tag(e)}`);
          else add(`${name}'s ${item} activated`);
          return;
        }
        case 'healed': {
          let d = change(hpOf.get(i));
          const next = log[ti + 1]?.hp?.[keyOf(e.actor, e.foe)];
          if (d == null && next != null && next > at(e)) {
            // Its HP box wasn't read: the next turn's start says how much (end-of-turn healing is last).
            d = next - at(e);
            hp.set(keyOf(e.actor, e.foe), next);
          }
          const by = healCause(e, i);
          const amount = d == null ? 'some' : pct(d);
          add(by ? `${by} restored ${amount} of ${who(e.actor, e.foe)}'s HP${d == null ? '' : tag(e)}` : `${name} restored ${amount} of its HP${d == null ? '' : tag(e)}`);
          return;
        }
        case 'effective': {
          // Said with the damage when that was read; otherwise on its own.
          const named = String(e.actor).split(' and ');
          const told = ev.slice(0, i).some((x, j) => x.type === 'hp' && !causeOf.has(j) && named.includes(String(x.actor)) && !!x.foe === !!e.foe);
          if (!told) add(`it's ${String(e.how)} on ${who(e.actor, e.foe)}`, mover ? sideOf(mover) : s, !!mover);
          return;
        }
        case 'immune':
          add(`it doesn't affect ${who(e.actor, e.foe)}`, mover ? sideOf(mover) : s, !!mover);
          return;
        case 'protected':
          if (!(mover && same(mover, e) && /protect|detect/i.test(String(mover.move)))) add(`${who(e.actor, e.foe)} protected itself`, s, !!mover);
          return;
        case 'crit':
          add(`a critical hit${e.actor ? ` on ${who(e.actor, e.foe)}` : ''}`, mover ? sideOf(mover) : s, !!mover);
          return;
        case 'avoided':
          add(`${who(e.actor, e.foe)} avoided the attack`, mover ? sideOf(mover) : s, !!mover);
          return;
        case 'failed':
          add('but it failed', mover ? sideOf(mover) : null, !!mover);
          return;
        case 'flinch':
          add(`${name} flinched and couldn't move`);
          return;
        case 'status':
          add(String(e.status).toLowerCase() === 'confused' ? `${name} became confused` : `${name} is ${String(e.status).toLowerCase()}`);
          return;
        case 'terrain_end':
          terrain = null;
          add(`${label(TERRAIN, e.terrain)} ended`, null);
          return;
        case 'ability': {
          const ab = String(e.ability);
          const targets = e.targets as { actor: string; foe: boolean }[] | undefined;
          const next = ev[i + 1];
          if (next && (next.type === 'terrain' || next.type === 'weather') && !(ev[i - 1]?.type === 'move_used')) {
            add(`${name}'s ${ab} ${next.type === 'terrain' ? `set up ${label(TERRAIN, next.terrain)}` : `brought ${label(WEATHER, next.weather)}`}`);
          } else if (targets?.length && ab.toLowerCase() === 'intimidate')
            add(`${name}'s Intimidate lowered the Attack of ${targets.map((t) => who(t.actor, t.foe)).join(' and ')}`);
          else if (targets?.length) add(`${name}'s ${ab}: ${targets.map((t) => who(t.actor, t.foe)).join(' and ')}`);
          else add(`${name}'s ${ab}`);
          return;
        }
        case 'terrain': {
          terrain = { name: label(TERRAIN, e.terrain), until: turn.turn + 5 };
          const prev = ev[i - 1];
          if (prev && (prev.type === 'ability' || prev.type === 'move_used')) return; // told with its cause
          add(`${terrain.name} covered the battlefield`, null);
          return;
        }
        case 'weather': {
          const prev = ev[i - 1];
          if (prev && (prev.type === 'ability' || prev.type === 'move_used')) return;
          add(`${cap(label(WEATHER, e.weather))} began`, null);
          return;
        }
        case 'weather_end':
          add(`the weather ended (${String(e.weather)})`, null);
          return;
        case 'stat': {
          const targets = e.targets as { actor: string; foe: boolean }[];
          const ch = Number(e.change);
          add(
            `${targets.map((t) => who(t.actor, t.foe)).join(' and ')}'s ${(e.stats as string[]).join(' and ')} ${STAGES[Math.max(-3, Math.min(3, ch))] ?? (ch > 0 ? 'rose' : 'fell')} (${ch > 0 ? '+' : ''}${ch})`,
            targets[0]?.foe ? 'foe' : 'you',
          );
          return;
        }
        case 'switch_in':
          mover = null;
          add(`${name} came in${tag(e)}`);
          return;
        case 'switch_out':
          add(`${name} went back${tag(e)}`);
          return;
        case 'fainted':
          hp.set(keyOf(e.actor, e.foe), 0);
          add(`${name} fainted`);
          return;
        case 'mega':
          add(`${name} Mega Evolved${e.into ? ` into ${String(e.into)}` : ''}`);
          return;
        case 'tailwind':
          add(`a tailwind blew behind ${s === 'foe' ? 'the opposing team' : 'your team'}`);
          return;
        case 'tailwind_end':
          add(`${s === 'foe' ? "the opposing team's" : 'your'} tailwind petered out`);
          return;
        case 'trick_room':
          add(/returned/i.test(String(e.trick_room)) ? 'the twisted dimensions returned to normal' : 'the dimensions were twisted (Trick Room)', null);
          return;
        case 'forfeit':
          add('the battle ended by forfeit', null);
          return;
        default:
          add(`${who(e.actor, e.foe)} ${e.type.replace(/_/g, ' ')}`.trim());
      }
    });
    out.set(turn.turn, lines);
  }
  return out;
}
