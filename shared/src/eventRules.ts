/**
 * Events played under their own rules, told apart by name: niche rule sets ("Off Meta Fight Club", "Monotype Tour",
 * "MonoRegion", "Fork the Meta") and Smogon-style tiers ("VGC UU Regulation M-C"). Their teams are built for a different game, so a
 * rare pick placing well there says little about the main format: Meta › Unique Winners hides them by default.
 *
 * ponytail: the patterns come from the event names actually in the database (2026-11-23); add one here when a new kind
 * of side event shows up.
 */

/** Niche rule sets, matched anywhere in the event name (any case, with or without a space or hyphen). */
export const NICHE_EVENT_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'Off Meta', pattern: /off[\s-]?meta/i },
  { label: 'Mono Type', pattern: /mono[\s-]?type/i },
  { label: 'Mono Region', pattern: /mono[\s-]?region/i },
  { label: 'Little Cup', pattern: /little[\s-]?cup/i },
  // "Fork the Meta (FTM)": the usual top picks are banned (its teams: Maushold, Mimikyu, Scrafty; no Incineroar).
  { label: 'Fork the Meta', pattern: /fork[\s-]?the[\s-]?meta/i },
];

/** Smogon-style tiers, as whole capitalised words (so "nu" inside a word or a name never counts). */
export const SMOGON_TIERS = ['Ubers', 'UU', 'RU', 'NU', 'PU', 'ZU', 'BL', 'LC'] as const;
const TIER_PATTERN = new RegExp(`(?<![A-Za-z])(${SMOGON_TIERS.join('|')})(?![A-Za-z])`);

/** What kind of side event a name says it is: a niche rule set, a Smogon tier, or null for a regular event. */
export function eventRules(name: string): { kind: 'niche' | 'tier'; label: string } | null {
  for (const r of NICHE_EVENT_RULES) if (r.pattern.test(name)) return { kind: 'niche', label: r.label };
  const tier = TIER_PATTERN.exec(name);
  return tier ? { kind: 'tier', label: tier[1]! } : null;
}
