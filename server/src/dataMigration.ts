import fs from 'node:fs';
import path from 'node:path';
import { parsePaste } from '@sablemetrics/shared';
import { applyPendingMove, ensureDataFolder, migrateLegacy, resolveDataRoot } from './dataFolder';
import { nextTeamId, readMyTeams, writeTeamFile } from './opponent';
import { DATA_DIR, LEGACY_DIRS, REPLAYS_DIR, TEAMS_DIR } from './paths';
import type { Dex } from './reverse';

let prepared = false;

/**
 * Before Professor's Eye's server starts: the shared save folder's layout (dataFolder.ts), a folder change chosen in another
 * app, and on the first launch after the switch its data moved in from where it used to live (the app's user data
 * folder, or the repo's data/ in development): recordings and their turn logs into ProfessorsEye/Replays (merged, never
 * over a file), its settings and Results Log corrections into ProfessorsEye/, its saved teams into the shared Teams/ folder
 * (one file each, skipping one already there; the old file renamed *.migrated.json). The reader's Python environment
 * stays put (a cache, not data). Never with SABLEMETRICS_DATA_ROOT or PROFEYE_DATA_DIR set (developers and tests).
 */
export function prepareDataFolder(dex?: Dex): string[] {
  if (prepared || process.env.PROFEYE_DATA_DIR) return [];
  prepared = true;
  const { root, from } = resolveDataRoot('professorseye');
  const followed = applyPendingMove('professorseye');
  ensureDataFolder(root, 'professorseye');
  if (from === 'env') return followed;
  const moved = [...followed];
  for (const old of LEGACY_DIRS) {
    if (!fs.existsSync(old) || path.resolve(old) === path.resolve(DATA_DIR)) continue;
    // A recordings folder picked in the recorder that is the old default: back to the new default.
    const settings = path.join(old, 'tutor-settings.json');
    try {
      const s = JSON.parse(fs.readFileSync(settings, 'utf8')) as { recordingsDir?: string };
      if (s.recordingsDir && path.resolve(s.recordingsDir) === path.resolve(old, 'recordings')) {
        delete s.recordingsDir;
        fs.writeFileSync(settings, JSON.stringify(s, null, 1));
      }
    } catch {
      /* none */
    }
    moved.push(...teamsFrom(old, dex));
    moved.push(
      ...migrateLegacy({
        oldDir: old,
        backupDir: path.join(DATA_DIR, 'backups'),
        moves: [
          { from: path.join(old, 'recordings'), to: REPLAYS_DIR },
          { from: settings, to: path.join(DATA_DIR, 'tutor-settings.json') },
          { from: path.join(old, 'results.json'), to: path.join(DATA_DIR, 'results.json') },
        ],
      }),
    );
  }
  return moved;
}

/** The old my-teams.json (or the single my-team.json before it) as team files in the shared Teams/ folder. */
function teamsFrom(old: string, dex?: Dex): string[] {
  const out: string[] = [];
  for (const name of ['my-teams.json', 'my-team.json']) {
    const file = path.join(old, name);
    if (!fs.existsSync(file)) continue;
    let teams: { name?: string; paste?: string }[] = [];
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
      teams = Array.isArray(j) ? j : [j as { paste?: string }];
    } catch {
      continue;
    }
    const have = readMyTeams(TEAMS_DIR);
    fs.mkdirSync(TEAMS_DIR, { recursive: true });
    let n = 0;
    for (const t of teams) {
      if (!t?.paste || !parsePaste(t.paste).length) continue;
      if (have.some((h) => h.paste.trim() === t.paste!.trim())) continue;
      const team = { id: nextTeamId(TEAMS_DIR), name: t.name ?? 'My team', paste: t.paste, species: [], savedAt: '' };
      writeTeamFile(TEAMS_DIR, team, dex, null);
      n++;
    }
    fs.renameSync(file, file.replace(/\.json$/, '.migrated.json'));
    out.push(`${name} (${n} team${n === 1 ? '' : 's'} into Teams/)`);
  }
  return out;
}
