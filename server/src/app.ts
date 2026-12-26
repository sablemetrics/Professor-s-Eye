import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { sablemetricsPython, findSablemetrics, tutorCommand, type Sablemetrics } from './sablemetrics';
import { DATA_DIR, REPLAYS_DIR, REPO_ROOT, TEAMS_DIR } from './paths';
import { chooseFolderDefault, compressCommand, currentOs, openCommand, pythonPath } from './platform';
import { tutorRoutes, type TutorOptions } from './routes/tutor';
import { capabilityRoutes, exportDlss } from './dlss';
import { webRoutes } from './routes/web';
import { importTeam, opponentRoutes } from './opponent';
import { resultsRoutes } from './results';
import { sharedDb, sharedDbPath, sharedDbRoutes } from './sharedDb';
import { gameDataDir, gameDataRoutes, gameDataStatus } from './gameData';
import { teamFolderRoutes } from './routes/teamFolder';
import { APP_FOLDER, dataRoot } from './dataFolder';

/** GET /api/profeye: what Professor's Eye has to work with (shown by the app's status line). */
export interface ProfEyeStatus {
  version: string;
  os: string;
  /** The screen reader's Python is set up (needed for auto recording and turn logs). */
  reader: boolean;
  ocr: 'vision' | 'tesseract';
  /** BillBot on this computer (its Python runs match reviews; hidden from the Professor's Eye user). */
  billbot: { found: boolean; review: boolean };
  /** The shared database is there (the formats and names in other languages the pages read; Sablemetrics makes it). */
  database: boolean;
  /** The published database's files are pulled (the game data the reader and View Opponent's Team use: gameData.ts). */
  gameData: boolean;
  dataDir: string;
}

export interface ServerOptions {
  logger?: boolean;
  /** Serve the built web app (web/dist); a path overrides it. */
  web?: boolean | string;
  /** Overrides for the recordings API (the app passes Electron's folder picker and file manager). */
  tutor?: TutorOptions;
  sablemetrics?: Sablemetrics;
  version?: string;
}

/**
 * Professor's Eye's local server: the recordings API (routes/tutor.ts) with this OS's steps filled in, BillBot for match
 * reviews (sablemetrics.ts, hidden from the user), the shared save folder (teams, the shared database read directly:
 * sharedDb.ts), and the built web app. Works without Sablemetrics running. One process, 127.0.0.1 only.
 */
/**
 * The game data the screen reader checks text against: the published database's files when they're pulled
 * (PROFEYE_GAME_DATA: gameData.ts), else the shared database when Sablemetrics made one (PROFEYE_NAMES_DB: the reader
 * reads the same tables and columns), else the copy the app ships (sim/names.db, sim/dex.json). Either variable, set
 * before the start, wins. Checked before each run, so data pulled since the start is used.
 */
const namesFixed = !!process.env.PROFEYE_NAMES_DB;
const gameDataFixed = !!process.env.PROFEYE_GAME_DATA;
export function withSharedNames<T>(command: (args: string[]) => T): (args: string[]) => T {
  return (args) => {
    if (!gameDataFixed) {
      if (gameDataStatus().hasData) process.env.PROFEYE_GAME_DATA = gameDataDir();
      else delete process.env.PROFEYE_GAME_DATA;
    }
    if (!namesFixed) {
      const db = sharedDbPath();
      if (fs.existsSync(db)) process.env.PROFEYE_NAMES_DB = db;
      else delete process.env.PROFEYE_NAMES_DB;
    }
    return command(args);
  };
}

export function buildServer(opts: ServerOptions = {}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 * 1024 });
  const b = opts.sablemetrics ?? findSablemetrics();
  const python = opts.tutor?.python ?? pythonPath();
  tutorRoutes(app, {
    python,
    cwd: REPO_ROOT,
    command: withSharedNames(tutorCommand(python, b)),
    compress: compressCommand(),
    open: openCommand(),
    chooseFolder: chooseFolderDefault(),
    ...(currentOs() === 'win32' && { dlss: exportDlss }),
    // A team read from Pokémon Champions (the Box or a team summary) goes into the shared Teams/ folder under its name,
    // updating the team of that name: with Professor's Eye's own game data, so it works without Sablemetrics.
    onBoxTeam: (box) => importTeam(TEAMS_DIR, box.team ?? '', box.paste),
    ...opts.tutor,
  });
  capabilityRoutes(app);
  sharedDbRoutes(app); // formats, the Pokémon index and translated names, from the shared database
  gameDataRoutes(app); // the published database's files, pulled from GitHub
  opponentRoutes(app, TEAMS_DIR);
  // Saved teams and Users from the shared save folder (the Team Builder's Teams/ and Sablemetrics' users.json), so the
  // Teams tab and the match screen read the same teams as every other app.
  teamFolderRoutes(app, { teamsDir: TEAMS_DIR, usersFile: path.join(dataRoot('professorseye'), APP_FOLDER.sablemetrics, 'users.json') });
  // The Results Log reads the turn logs in the recorder's save folder (tutor-settings.json, else ProfessorsEye/Replays).
  resultsRoutes(app, {
    dataDir: DATA_DIR,
    teamsDir: TEAMS_DIR,
    recordingsDir: () => {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tutor-settings.json'), 'utf8')).recordingsDir;
        if (typeof d === 'string' && path.isAbsolute(d)) return d;
      } catch {
        /* the default */
      }
      return REPLAYS_DIR;
    },
  });
  app.get('/api/health', async () => ({ ok: true, app: 'professors-eye' }));
  app.get('/api/profeye', async (): Promise<ProfEyeStatus> => {
    const ocr = (process.env.TUTOR_OCR === 'tesseract' || process.env.TUTOR_OCR === 'vision'
      ? process.env.TUTOR_OCR
      : currentOs() === 'darwin' ? 'vision' : 'tesseract') as ProfEyeStatus['ocr'];
    return {
      version: opts.version ?? '0.1.0',
      os: currentOs(),
      reader: fs.existsSync(python),
      ocr,
      billbot: { found: !!b.dir, review: !!sablemetricsPython(b) },
      database: !!sharedDb(),
      gameData: gameDataStatus().hasData,
      dataDir: DATA_DIR,
    };
  });
  if (opts.web) webRoutes(app, typeof opts.web === 'string' ? opts.web : path.join(REPO_ROOT, 'web', 'dist'));
  return app;
}
