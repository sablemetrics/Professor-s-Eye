import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHARED_FOLDER, appDataDir, dataRoot } from './dataFolder';

/**
 * Where Professor's Eye keeps things (Sablemetrics' server/src/paths.ts has the same names, so the shared routes import them
 * unchanged):
 *   REPO_ROOT    the folder holding sim/ (the screen reader) and web/dist; PROFEYE_ROOT overrides it (the packaged app
 *                points it at its resources)
 *   DATA_DIR     its own data in the shared save folder (dataFolder.ts): ProfessorsEye/ (settings, results); PROFEYE_DATA_DIR
 *                overrides it
 *   REPLAYS_DIR  match recordings and their turn logs: ProfessorsEye/Replays (a folder chosen in the recorder wins)
 *   TEAMS_DIR    saved teams, shared with the other apps: Teams/
 *   LEGACY_DIRS  where its data was before the shared folder (moved in on first launch: dataMigration.ts)
 */
export const REPO_ROOT = process.env.PROFEYE_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const own = process.env.PROFEYE_DATA_DIR;
export const DATA_DIR = own ?? appDataDir('professorseye');
export const REPLAYS_DIR = path.join(DATA_DIR, 'Replays');
export const TEAMS_DIR = own ? path.join(own, 'teams') : path.join(dataRoot('professorseye'), SHARED_FOLDER.teams);
export const LEGACY_DIRS = [
  process.env.PROFEYE_LEGACY_DIR, // the app's old user data folder (app/src/main.ts)
  path.join(os.homedir(), 'Library', 'Application Support', "Professor's Eye", 'data'),
  path.join(REPO_ROOT, 'data'),
].filter((d, i, a): d is string => !!d && a.indexOf(d) === i);
