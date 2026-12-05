# Damage mechanics reference (Generation V onward)

Summary of Bulbapedia's [Damage](https://bulbapedia.bulbagarden.net/wiki/Damage) page, section
"Generation V onward" (fetched 2026-10-17; cached in `data/raw/bulbapedia/`). This is reference
material for Session 8 (damage engine), not a copy of the page.

> ⚠️ Bulbapedia flags this section as **incomplete for Pokémon Champions**: Champions-only
> modifiers (e.g. reduced damage through Protect from Unseen Fist / Piercing Drill, sun effects
> from Mega Sol) are not yet listed. Check the Champions abilities in our DB (`abilities.effect_text`)
> and Showdown's calc for these before Session 8.

## Formula

```
base = floor( floor( floor(2 × Level / 5 + 2) × Power × A / D ) / 50 ) + 2

damage = base × Targets × PB × Weather × GlaiveRush × Critical × random
              × STAB × Type × Burn × other × ZMove × TeraShield
```

Apply the multipliers **in this order**, rounding after each step (see Rounding).
Level is always **50** in Champions.

| Term               | Value                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A / D              | Attacker's Atk / target's Def for physical moves; SpA / SpD for special. Moves like Psyshock use the target's Def. On a crit, ignore the attacker's negative stages and the target's positive stages.                                                                                                                                                                                                                      |
| Targets            | **0.75** if the move hits more than one target when it executes (spread moves in doubles), else 1.                                                                                                                                                                                                                                                                                                                         |
| PB                 | 0.25 for Parental Bond's second hit, else 1.                                                                                                                                                                                                                                                                                                                                                                               |
| Weather            | **1.5**: Water in rain; Fire (or Hydro Steam) in sun. **0.5**: Water (not Hydro Steam) in sun; Fire in rain. 1 if Cloud Nine / Air Lock is on the field.                                                                                                                                                                                                                                                                   |
| GlaiveRush         | 2 if the target used Glaive Rush last turn.                                                                                                                                                                                                                                                                                                                                                                                |
| Critical           | **1.5** on a crit (rounded down). Always 1 vs Battle Armor / Shell Armor / Lucky Chant. Always-crit moves: Storm Throw, Frost Breath, Zippy Zap, Surging Strikes, Wicked Blow, Flower Trick; also Merciless vs a poisoned target, and Laser Focus.                                                                                                                                                                         |
| random             | Random integer **85–100**, then `floor(x × r / 100)`. 16 possible rolls.                                                                                                                                                                                                                                                                                                                                                   |
| STAB               | **1.5** if the move's type matches one of the user's types; **2** with Adaptability. 1 for typeless moves. (Tera rules don't apply to Champions.)                                                                                                                                                                                                                                                                          |
| Type               | Product of the matchups against each target type (0, 0.25, 0.5, 1, 2, 4), rounded down. See `typeChart.ts`. Overrides: Scrappy (Normal/Fighting hit Ghost), Freeze-Dry (2× vs Water), Flying Press (× Flying effectiveness), Ring Target / Foresight / Miracle Eye (ignore immunity), Thousand Arrows / grounded Flying (Ground hits Flying neutrally), strong winds (super-effective vs Flying → 1), Tar Shot (Fire × 2). |
| Burn               | **0.5** if the attacker is burned, the move is physical, the attacker lacks Guts, and the move isn't Facade.                                                                                                                                                                                                                                                                                                               |
| other              | Product of the item/ability/move modifiers below (4096-based).                                                                                                                                                                                                                                                                                                                                                             |
| ZMove / TeraShield | Z-Moves, Max Moves and Tera Raids: not applicable to Champions, always 1.                                                                                                                                                                                                                                                                                                                                                  |

## Rounding

From Gen V there are three kinds of rounding:

1. **Floor** inside the base-damage formula.
2. **pokeRound**, nearest integer, rounding **down** at .5. Used for each multiplier step after base damage.
3. **Round half up**, nearest integer, rounding **up** at .5. Used when chaining the 4096-based `other` modifiers.

`Critical` and `Type` results are rounded **down**. If the final damage is 0 it becomes **1**, unless Type is 0 (no damage).

## `other` modifiers, in order

Chain them starting from 4096: multiply by each value in order, round half up after each step, then divide by 4096.

| Effect                               | Value                                                                                                | Condition                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Moves vs Minimize                    | 2                                                                                                    | Target used Minimize; move is in the punish list (Stomp, Body Slam, Heavy Slam…). |
| Earthquake / Magnitude vs Dig        | 2                                                                                                    | Target is underground.                                                            |
| Surf / Whirlpool vs Dive             | 2                                                                                                    | Target is underwater.                                                             |
| Reflect / Light Screen / Aurora Veil | **0.5** in singles (**2732/4096 ≈ 0.667 in doubles**; not on Bulbapedia's page, verify in Session 8) | Matching category, not a crit, attacker lacks Infiltrator. Screens don't stack.   |
| Collision Course / Electro Drift     | 5461/4096                                                                                            | Super effective.                                                                  |
| Multiscale / Shadow Shield           | 0.5                                                                                                  | Target at full HP.                                                                |
| Fluffy                               | 0.5                                                                                                  | Contact move.                                                                     |
| Punk Rock                            | 0.5                                                                                                  | Sound move against the holder.                                                    |
| Ice Scales                           | 0.5                                                                                                  | Special move.                                                                     |
| Friend Guard                         | 0.75                                                                                                 | The target's ally has it.                                                         |
| Filter / Prism Armor / Solid Rock    | 0.75                                                                                                 | Super effective.                                                                  |
| Neuroforce                           | 1.25                                                                                                 | Super effective.                                                                  |
| Sniper                               | 1.5                                                                                                  | Crit.                                                                             |
| Tinted Lens                          | 2                                                                                                    | Not very effective.                                                               |
| Fluffy                               | 2                                                                                                    | Fire move.                                                                        |
| Type-resist Berries                  | 0.5                                                                                                  | Super effective and the matching type; Chilan Berry: any Normal move.             |
| Expert Belt                          | 4915/4096                                                                                            | Super effective.                                                                  |
| Life Orb                             | 5324/4096                                                                                            | Always.                                                                           |
| Metronome (item)                     | 1 + 819/4096 per consecutive use, max 2                                                              | Same move repeated.                                                               |

When several holders trigger, they apply in order of the holders' out-of-battle Speed.

## Not covered by this section (handle in Sessions 7–8)

These live elsewhere on Bulbapedia or in Showdown's calc:

- **Power modifiers**: Technician, Sheer Force, Iron Fist, Strong Jaw, Tough Claws, Mega Launcher, Sharpness, type-boosting items, terrain (1.3×), Helping Hand.
- **Attack and Defense modifiers**: Choice Band / Specs, Huge Power, Guts, Assault Vest, Eviolite, Intimidate and stat stages, sandstorm SpD and snow Def boosts.
- **Stat formula**: implemented in `stats.ts` (HP = base + SP + 75; others = floor(nature × (base + SP + 20)); max 32 SP per stat, 66 total). Verified against Serebii and @smogon/calc.
- **Mega Evolution**: use the Mega's base stats, types and ability from the turn it Mega Evolves.
- **Validation**: compare against calc.pokemonshowdown.com (Champions mode) for known damage ranges.

## Resolved in Session 8

- **The damage engine wraps `@smogon/calc` 0.12.0 in Champions mode (gen 0)**: `damage.ts`, imported from `@sablemetrics/shared/damage`. The open questions above are answered by the calc's `mechanics/champions.js`, which models the Champions-only abilities (Eelevate, Fire Mane, Aura Guard, Mega Sol, Piercing Drill).
- **Verified independently**: `shared/test/damage.test.ts` implements this file's formula (floor → spread → crit → random → STAB → type → 4096-based final mods) and gets **exactly the same 16 rolls** as the engine for spread, singles, special, crit and multi-hit cases.
- **Screens in doubles** are confirmed at 2732/4096 (≈0.667), and 0.5 in singles.
- **Data agreement**: our Serebii data and the calc's gen 0 data match on every base stat and type (347 rows) and on every move's type, category and power (510 moves). The calc doesn't store negative priority, so ours is the source for that.
