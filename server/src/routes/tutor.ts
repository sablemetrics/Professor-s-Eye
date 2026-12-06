import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { TeamRef } from '@sablemetrics/shared';
import { DEFAULT_RECORDING_QUALITY, RECORDING_QUALITIES, recordingQuality } from '@sablemetrics/shared';
import type { TutorBoxTeam, TutorLive, TutorLiveRequest, TutorRecording, TutorReviewJob, TutorStatus, TutorUpload, TutorWatch } from '@sablemetrics/shared';
import { DATA_DIR, REPLAYS_DIR, REPO_ROOT } from '../paths';

/**
 * A team argument for the sidecar: a tournament team id, or a Team Builder team sent from the browser
 * (`{ name, slots }`: the player's teams live there, never on the server), written to a temporary JSON
 * file → `json:<file>`. `invalid` makes the error for a bad value. Shared with the Simulator routes.
 */
export function writeTeamArg(v: unknown, name: string, invalid: (message: string) => Error = (m) => new Error(m)): string {
  if (v && typeof v === 'object' && Array.isArray((v as { slots?: unknown }).slots)) {
    const t = v as { name?: unknown; slots: unknown[] };
    if (t.slots.length < 1 || t.slots.length > 6) throw invalid(`${name} must have 1 to 6 Pokémon.`);
    const slots = t.slots.map((s) => {
      const o = (s ?? {}) as Record<string, unknown>;
      const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : null);
      const sp = (o.sp ?? {}) as Record<string, unknown>;
      return {
        species: str(o.species, 100),
        item: str(o.item, 60),
        ability: str(o.ability, 60),
        nature: str(o.nature, 20),
        sp: Object.fromEntries(['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map((k) => [k, Math.max(0, Math.min(32, Number(sp[k]) || 0))])),
        moves: Array.isArray(o.moves) ? o.moves.filter((m): m is string => typeof m === 'string').slice(0, 4).map((m) => m.slice(0, 60)) : [],
      };
    });
    const dir = path.join(os.tmpdir(), 'sablemetrics-teams');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${name}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
    fs.writeFileSync(file, JSON.stringify({ name: typeof t.name === 'string' ? t.name.slice(0, 80) : 'Your team', slots }));
    return `json:${file}`;
  }
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 2_147_483_647)
    throw invalid(`${name} must be a team id (a whole number from 1).`);
  return String(n);
}

/**
 * Switch Live Tutor (Learn › Live Tutor): practice and casual play only, never ranked or official play.
 *
 * GET  /api/tutor                      TutorStatus (live tutor running? review job, your recordings)
 * POST /api/tutor/live                 { on, practiceOnly, team?, format?, source? } start / stop
 *                                      `sim tutor live`; refused without practiceOnly: true
 * GET  /api/tutor/state                the live tutor's tracked battle + advice (relayed from its
 *                                      page on 127.0.0.1, so the app shows it on any device)
 * POST /api/tutor/review               { file, team?, format? } `sim tutor log` on a recording
 * GET  /api/tutor/recordings/:file/log the saved turn log (+ BillBot's review)
 * POST /api/tutor/preview             { foe: [up to six names] } their team preview, entered by hand
 * POST /api/tutor/recording            { on, type?, name?, auto?, file? } start / stop a recording made
 *                                      from the page's Switch screen, or a video file being imported
 *                                      (name); the page uploads it in chunks (POST …/recording/chunk?file=,
 *                                      body video/mp4 or video/webm) into the replays folder (ProfessorsEye/Replays). A Switch-screen
 *                                      recording stopped while the detector runs gets its turn log with
 *                                      each turn's time in the video (<name>.log.json)
 * POST /api/tutor/watch                { on } the Auto Match Recorder's detector (`sim tutor watch`):
 *                                      reads the screen only for match start / end and turn times; no
 *                                      advice, no opt-in needed
 * GET  /api/tutor/watch/state          what the detector sees (phase, turn, done), and the team on Pokémon
 *                                      Champions' Box screen as it's read (box): each change is saved as a
 *                                      Showdown paste in <save folder>/teams/<team name>.txt, and handed to
 *                                      `onBoxTeam` (unused by Sablemetrics now: the browser saves Box teams to its own Team Builder)
 *   A Switch-screen recording, once stopped, is renamed "<date time> vs <opponent>" when the detector
 *   read their trainer name, and compressed (HEVC through the Mac's encoder, seekable) at the chosen quality.
 * PUT  /api/tutor/quality              { quality } 0 Best quality … 4 Most compressed (RECORDING_QUALITIES;
 *                                      default 2, ~2 Mbit/s): the recording and compression bitrates, saved
 * POST /api/tutor/recordings/:file/compress   compress one now (queued, one at a time)
 * POST /api/tutor/recordings/open      open the save folder in Finder        (this Mac only)
 * GET  /api/tutor/location             the save folder; PUT { dir } sets it   (this Mac only)
 * POST /api/tutor/location/choose      pick the save folder in a Finder dialog (this Mac only)
 * PUT  /api/tutor/recordings/:file/favorite  { favorite } star / unstar a recording
 * DELETE /api/tutor/recordings/:file   delete a recording and its turn log (not while in use)
 * GET  /api/tutor/recordings/:file/video  the recording itself (Range requests, for the page's player)
 * POST /api/tutor/frame                a JPEG / PNG frame from the page's Live Tutor screen (source
 *                                      "screen"): written to the tutor's frames folder, newest read
 *
 * Like BillBot online, the live tutor is its own long-running process (the Sim page's controls stay
 * free). Recording names are checked against the replays folder, and argv is built from validated
 * values only.
 */
export interface TutorOptions {
  python?: string;
  cwd?: string;
  recordingsDir?: string;
  /** The live tutor's page port on 127.0.0.1 (default 8790). */
  port?: number;
  /** The match detector's port on 127.0.0.1 (default 8795). */
  watchPort?: number;
  /** How `sim tutor …` is invoked (tests inject a stub). */
  command?: (args: string[]) => { cmd: string; args: string[] };
  /** Where the chosen save folder is remembered (default data/tutor-settings.json). */
  settingsFile?: string;
  /** How a recording is compressed / its codec read / the folder opened / a folder picked (tests stub). */
  compress?: (input: string, output: string, kbps: number) => { cmd: string; args: string[] };
  /** How a clip is cut from a recording (from / length in seconds; tests stub). */
  clip?: (input: string, output: string, from: number, length: number) => { cmd: string; args: string[] };
  probe?: (file: string) => string | null;
  open?: (dir: string) => { cmd: string; args: string[] };
  chooseFolder?: () => Promise<string | null>;
  /** A team read from the Box screen changed: save it (Sablemetrics: its Team Builder team); returns that team's name. */
  onBoxTeam?: (box: TutorBoxTeam) => string | null;
}

/** Requests from this Mac only (choosing folders and opening Finder act on the Mac itself). */
const fromThisMac = (ip: string) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

const VIDEO = /\.(mp4|mov|mkv|webm)$/i;

type SeenSide = { active?: string[]; fainted?: string[]; seen?: Record<string, { hp?: number | null; mega?: boolean }> };
/** The overlay's view of the detector's state (exported for tests): names and HP of each side's Pokémon in play. */
export function overlayOf(st: Record<string, unknown>) {
  const side = (s: SeenSide | undefined) =>
    s
      ? {
          active: (s.active ?? []).map((name) => ({ name, hp: s.seen?.[name]?.hp ?? null })),
          seen: Object.keys(s.seen ?? {}).length,
          fainted: (s.fainted ?? []).length,
        }
      : null;
  const sides = (st.sides ?? {}) as { you?: SeenSide; foe?: SeenSide };
  const preview = (st.preview ?? {}) as { you?: string[]; foe?: string[] };
  return {
    phase: (st.phase as 'idle' | 'preview' | 'battle' | 'ended') ?? 'idle',
    turn: Number(st.turn) || 0,
    opponent: (st.opponent as string | null) ?? null,
    preview: { you: (preview.you ?? []).filter(Boolean), foe: (preview.foe ?? []).filter(Boolean) },
    you: side(sides.you),
    foe: side(sides.foe),
  };
}

/** The tags a turn note can carry (web/src/lib/notes.ts has the same list, with labels). */
export const NOTE_TAGS = ['misplay', 'good-read', 'check-calc', 'key-moment'] as const;
/** A note on a moment of a recording: where (seconds, the turn), what you noted, its tags. */
export interface TurnNote {
  id: string;
  t: number;
  turn: number | null;
  text: string;
  tags: (typeof NOTE_TAGS)[number][];
  createdAt: string;
}
/** A turn up to this long before a recording started still belongs to it (clock differences). */
const RECORDING_SLACK_S = 5;
const MAX_OUTPUT = 8192;

export function tutorRoutes(app: FastifyInstance, opts: TutorOptions = {}) {
  const python = opts.python ?? path.join(REPO_ROOT, 'sim/.venv/bin/python');
  const cwd = opts.cwd ?? REPO_ROOT;
  const defaultDir = REPLAYS_DIR; // ProfessorsEye/Replays in the shared save folder
  const settingsFile = opts.settingsFile ?? path.join(DATA_DIR, 'tutor-settings.json');
  // The recorder settings: the save folder (null = the default) and the recording quality.
  const settings = (): { recordingsDir?: unknown; quality?: unknown } => {
    try {
      return JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    } catch {
      return {};
    }
  };
  const saveSettings = (change: { recordingsDir?: string | null; quality?: number }) => {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify({ ...settings(), ...change }, null, 1));
  };
  const savedDir = (): string | null => {
    const d = settings().recordingsDir;
    return typeof d === 'string' && path.isAbsolute(d) ? d : null;
  };
  const quality = (): number => {
    const q = settings().quality;
    return Number.isInteger(q) && (q as number) >= 0 && (q as number) < RECORDING_QUALITIES.length ? (q as number) : DEFAULT_RECORDING_QUALITY;
  };
  let dir = opts.recordingsDir ?? savedDir() ?? defaultDir;
  const compressCmd =
    opts.compress ??
    ((input: string, output: string, kbps: number) => ({
      cmd: 'ffmpeg',
      // HEVC at the chosen quality's bitrate (capped at 1.25×: the encoder overshoots a plain target). Standard,
      // ~2 Mbit/s, is ~80% smaller than the browser's recording and the screen text still reads for analysis.
      args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-c:v', 'hevc_videotoolbox', '-b:v', `${kbps}k`,
        '-maxrate', `${Math.round(kbps * 1.25)}k`, '-bufsize', `${Math.round(kbps * 2.5)}k`, '-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart', '-f', 'mp4', output],
    }));
  const codecs = new Map<string, string | null>(); // "file|size|mtime" → codec
  const probe =
    opts.probe ??
    ((file: string) => {
      const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file], {
        encoding: 'utf8',
        timeout: 5000,
      });
      return r.status === 0 ? r.stdout.trim() || null : null;
    });
  const openCmd = opts.open ?? ((d: string) => ({ cmd: 'open', args: [d] }));
  const chooseFolder =
    opts.chooseFolder ??
    (() =>
      new Promise<string | null>((resolve) => {
        const c = spawn('osascript', ['-e', 'POSIX path of (choose folder with prompt "Save match recordings in:")']);
        let out = '';
        c.stdout.on('data', (d: Buffer) => (out += d.toString()));
        c.on('close', (code) => resolve(code === 0 ? out.trim().replace(/\/$/, '') || null : null));
        c.on('error', () => resolve(null));
      }));
  const compressing = new Set<string>();
  let compressQueue = Promise.resolve();
  const port = opts.port ?? 8790;
  const watchPort = opts.watchPort ?? 8795;
  const command = opts.command ?? ((args: string[]) => ({ cmd: python, args: ['-m', 'sim', 'tutor', ...args] }));

  let live: TutorLive | null = null;
  let liveChild: ReturnType<typeof spawn> | null = null;
  let review: TutorReviewJob | null = null;
  let framesDir: string | null = null; // source "screen": where the page's frames go
  let frameNo = 0;
  let watch: TutorWatch | null = null; // the Auto Match Recorder's detector
  let watchChild: ReturnType<typeof spawn> | null = null;
  let watchDir: string | null = null; // its frames folder (the page's frames go to every reader)

  const uploads = new Map<string, TutorUpload>(); // recordings / imports in progress, by file
  const recordingNow = () => [...uploads.values()].find((u) => u.kind === 'record') ?? null;

  app.addContentTypeParser(['image/jpeg', 'image/png'], { parseAs: 'buffer', bodyLimit: 8 * 1024 * 1024 }, (_req, body, done) =>
    done(null, body),
  );
  app.addContentTypeParser(['video/mp4', 'video/webm'], { parseAs: 'buffer', bodyLimit: 64 * 1024 * 1024 }, (_req, body, done) =>
    done(null, body),
  );

  const logPath = (file: string) => path.join(dir, file.replace(VIDEO, '.log.json'));
  const favPath = () => path.join(dir, 'favorites.json'); // the current save folder's
  const favorites = (): Set<string> => {
    try {
      const j = JSON.parse(fs.readFileSync(favPath(), 'utf8'));
      return new Set(Array.isArray(j) ? j.map(String) : []);
    } catch {
      return new Set();
    }
  };
  const saveFavorites = (fav: Set<string>) => {
    fs.writeFileSync(`${favPath()}.part`, JSON.stringify([...fav].sort(), null, 1));
    fs.renameSync(`${favPath()}.part`, favPath());
  };
  // Your notes on a recording's turns (notes.json in the save folder), by the recording's name without its extension, so
  // compressing (a new .mp4) keeps them; a rename moves them (nameAfter), a delete drops them.
  const notesPath = () => path.join(dir, 'notes.json');
  const noteKey = (file: string) => file.replace(VIDEO, '');
  const allNotes = (): Record<string, TurnNote[]> => {
    try {
      const j = JSON.parse(fs.readFileSync(notesPath(), 'utf8')) as unknown;
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, TurnNote[]>) : {};
    } catch {
      return {};
    }
  };
  const saveNotes = (all: Record<string, TurnNote[]>) => {
    for (const k of Object.keys(all)) if (!all[k]!.length) delete all[k];
    fs.writeFileSync(`${notesPath()}.part`, JSON.stringify(all, null, 1));
    fs.renameSync(`${notesPath()}.part`, notesPath());
  };
  const moveNotes = (from: string, to: string | null) => {
    const all = allNotes();
    const k = noteKey(from);
    if (!all[k]) return;
    if (to) all[noteKey(to)] = [...(all[noteKey(to)] ?? []), ...all[k]!];
    delete all[k];
    saveNotes(all);
  };
  const recordings = (): TutorRecording[] => {
    const fav = favorites();
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter((f) => VIDEO.test(f));
    } catch {
      return [];
    }
    return files
      .map((file) => {
        const st = fs.statSync(path.join(dir, file));
        let hasLog = false;
        let reviewed = false;
        let meta: Pick<TutorRecording, 'opponent' | 'result' | 'pokemon'> = {};
        try {
          const j = JSON.parse(fs.readFileSync(logPath(file), 'utf8'));
          hasLog = true;
          reviewed = Array.isArray(j.review);
          const names = new Set<string>([
            ...(j.preview?.you ?? []),
            ...(j.preview?.foe ?? []),
            ...Object.keys(j.sides?.you?.seen ?? {}),
            ...Object.keys(j.sides?.foe?.seen ?? {}),
          ]);
          meta = { opponent: j.opponent ?? null, result: j.result ?? null, pokemon: [...names].filter((n) => typeof n === 'string') };
        } catch {
          /* no log yet */
        }
        const key = `${file}|${st.size}|${st.mtimeMs}`;
        if (!codecs.has(key) && !compressing.has(file) && !uploads.has(file)) codecs.set(key, probe(path.join(dir, file)));
        return {
          file,
          size: st.size,
          modifiedAt: st.mtime.toISOString(),
          hasLog,
          reviewed,
          favorite: fav.has(file),
          ...meta,
          compressed: codecs.get(key) === 'hevc',
        };
      })
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.modifiedAt.localeCompare(a.modifiedAt));
  };
  /** A recording's name as given, only if it is one of the files in the replays folder. */
  const recording = (file: unknown): string | null =>
    typeof file === 'string' && recordings().some((r) => r.file === file) ? file : null;
  // A tournament team id, or a Team Builder team sent from the browser (writeTeamArg writes it to a file).
  const teamFormat = (b: { team?: TeamRef; format?: number }) => [
    ...(b.team ? ['--team', writeTeamArg(b.team, 'team')] : []),
    ...(b.format ? ['--format', String(b.format)] : []),
  ];
  const run = (args: string[], onOut: (s: string) => void, onDone: (ok: boolean) => void) => {
    const { cmd, args: argv } = command(args);
    const child = spawn(cmd, argv, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c: Buffer) => onOut(c.toString()));
    child.stderr.on('data', (c: Buffer) => onOut(c.toString()));
    child.on('error', () => onDone(false));
    child.on('close', (code) => onDone(code === 0));
    return child;
  };

  app.get('/api/tutor', async (): Promise<TutorStatus> => ({
    python: fs.existsSync(python),
    live,
    review,
    recordings: recordings(),
    recording: recordingNow(),
    watch,
    compressing: [...compressing],
    saveDir: dir,
    quality: quality(),
  }));

  app.post<{ Params: { file: string } }>('/api/tutor/recordings/:file/compress', async (req, reply) => {
    const file = recording(req.params.file);
    if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
    if (uploads.has(file)) return reply.code(409).send({ error: 'in_use', message: 'Still recording / importing.' });
    compress(file);
    return reply.code(202).send({ compressing: [...compressing] });
  });

  app.post('/api/tutor/recordings/open', async (req, reply) => {
    if (!fromThisMac(req.ip)) return reply.code(403).send({ error: 'local', message: 'Open the save folder on the Mac running Sablemetrics.' });
    fs.mkdirSync(dir, { recursive: true });
    const { cmd, args } = openCmd(dir);
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    return reply.code(204).send();
  });

  const setDir = (d: string): string | null => {
    const full = path.resolve(d);
    try {
      fs.mkdirSync(full, { recursive: true });
      fs.accessSync(full, fs.constants.W_OK);
    } catch {
      return null;
    }
    dir = full;
    saveSettings({ recordingsDir: full === defaultDir ? null : full });
    return full;
  };
  app.put<{ Body: { quality: number } }>(
    '/api/tutor/quality',
    {
      schema: {
        body: {
          type: 'object',
          required: ['quality'],
          additionalProperties: false,
          properties: { quality: { type: 'integer', minimum: 0, maximum: RECORDING_QUALITIES.length - 1 } },
        },
      },
    },
    async (req) => {
      saveSettings({ quality: req.body.quality });
      return { quality: quality() };
    },
  );
  app.get('/api/tutor/location', async () => ({ dir, isDefault: dir === defaultDir, defaultDir }));
  app.put<{ Body: { dir: string | null } }>(
    '/api/tutor/location',
    { schema: { body: { type: 'object', required: ['dir'], additionalProperties: false, properties: { dir: { type: ['string', 'null'], maxLength: 1024 } } } } },
    async (req, reply) => {
      if (!fromThisMac(req.ip)) return reply.code(403).send({ error: 'local', message: 'Set the save location on the Mac running Sablemetrics.' });
      if (uploads.size || compressing.size) return reply.code(409).send({ error: 'busy', message: 'Wait for the recording / compression to finish.' });
      const d = req.body.dir ?? defaultDir;
      if (!path.isAbsolute(d)) return reply.code(400).send({ error: 'dir', message: 'Give a full folder path.' });
      const full = setDir(d);
      return full ? reply.send({ dir: full }) : reply.code(400).send({ error: 'dir', message: 'Can’t save recordings in that folder.' });
    },
  );
  app.post('/api/tutor/location/choose', async (req, reply) => {
    if (!fromThisMac(req.ip)) return reply.code(403).send({ error: 'local', message: 'Set the save location on the Mac running Sablemetrics.' });
    if (uploads.size || compressing.size) return reply.code(409).send({ error: 'busy', message: 'Wait for the recording / compression to finish.' });
    const picked = await chooseFolder();
    if (!picked) return reply.code(204).send(); // cancelled
    const full = setDir(picked);
    return full ? reply.send({ dir: full }) : reply.code(400).send({ error: 'dir', message: 'Can’t save recordings in that folder.' });
  });

  app.post<{ Body: { foe: string[] } }>(
    '/api/tutor/preview',
    {
      schema: {
        body: {
          type: 'object',
          required: ['foe'],
          additionalProperties: false,
          properties: { foe: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 40 } } },
        },
      },
    },
    async (req, reply) => {
      if (!live) return reply.code(409).send({ error: 'idle', message: 'The Live Tutor isn’t running.' });
      try {
        const res = await fetch(`http://127.0.0.1:${port}/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ foe: req.body.foe }),
          signal: AbortSignal.timeout(2000),
        });
        return reply.code(res.ok ? 204 : 502).send();
      } catch {
        return reply.code(503).send({ error: 'starting', message: 'Waiting for the Live Tutor…' });
      }
    },
  );

  /** A safe new file name in the replays folder for an imported video ("My game.mov"). */
  const importName = (name: string) => {
    const base = path.basename(name).replace(/[^\w .()-]/g, '_').slice(0, 120);
    if (!VIDEO.test(base) || base.startsWith('.')) return null;
    const ext = path.extname(base);
    let file = base;
    for (let n = 2; fs.existsSync(path.join(dir, file)) || uploads.has(file); n++) file = `${base.slice(0, -ext.length)} (${n})${ext}`;
    return file;
  };
  const stamp = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  };
  /** The detector's view of the match just recorded → <file>.log.json, turn times as video seconds;
   * returns their trainer name when it was read. Only turns seen during this recording count: the
   * detector still holds the previous match after it ends, so a recording with no battle in it (the
   * Box, team building) gets no log and keeps its date / time name. */
  const saveTurns = async (u: TutorUpload): Promise<string | null> => {
    if (!watch) return null;
    try {
      const res = await fetch(`http://127.0.0.1:${watchPort}/state`, { signal: AbortSignal.timeout(2000) });
      const st = (await res.json()) as { log?: { turn: number; events: unknown[]; t?: number | null }[]; opponent?: string | null };
      const start = Date.parse(u.startedAt) / 1000;
      const during = (x: { t?: number | null }) => x.t != null && x.t >= start - RECORDING_SLACK_S;
      if (!(st.log ?? []).some(during)) return null; // no battle during this recording
      const log = (st.log ?? [])
        .filter((x) => x.t == null || during(x))
        .map((x) => ({ ...x, t: x.t == null ? null : Math.max(0, Math.round((x.t - start) * 10) / 10) }));
      if (!fs.existsSync(logPath(u.file)))
        fs.writeFileSync(logPath(u.file), JSON.stringify({ ...st, log, source: 'recorder' }, null, 1));
      return typeof st.opponent === 'string' && st.opponent.trim() ? st.opponent.trim() : null;
    } catch {
      return null; // no turn markers this time
    }
  };
  /** "2026-11-04 10-15-58.webm" → "2026-11-04 10-15-58 vs LordHadron.webm" (and its log). */
  const nameAfter = (file: string, opponent: string) => {
    const safe = opponent.replace(/[^\w .()-]/g, '_').slice(0, 40).trim();
    const ext = path.extname(file);
    let to = `${file.slice(0, -ext.length)} vs ${safe}${ext}`;
    for (let n = 2; fs.existsSync(path.join(dir, to)); n++) to = `${file.slice(0, -ext.length)} vs ${safe} (${n})${ext}`;
    fs.renameSync(path.join(dir, file), path.join(dir, to));
    if (fs.existsSync(logPath(file))) fs.renameSync(logPath(file), logPath(to));
    const fav = favorites();
    if (fav.delete(file)) saveFavorites(fav.add(to));
    moveNotes(file, to);
    return to;
  };
  /** Compress a recording to HEVC .mp4 (queued, one at a time); the original is replaced on success. */
  const compress = (file: string) => {
    if (compressing.has(file)) return;
    compressing.add(file);
    compressQueue = compressQueue.then(
      () =>
        new Promise<void>((resolve) => {
          const input = path.join(dir, file);
          const base = file.slice(0, -path.extname(file).length);
          const out = path.join(dir, `${base}.mp4`);
          const tmp = `${out}.part`;
          const { cmd, args } = compressCmd(input, tmp, recordingQuality(quality()).kbps);
          const c = spawn(cmd, args, { stdio: 'ignore' });
          const finish = (ok: boolean) => {
            try {
              if (ok && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
                fs.renameSync(tmp, out);
                if (out !== input) fs.rmSync(input, { force: true });
                const fav = favorites();
                if (out !== input && fav.delete(file)) saveFavorites(fav.add(`${base}.mp4`));
              } else fs.rmSync(tmp, { force: true });
            } finally {
              compressing.delete(file);
              resolve();
            }
          };
          c.on('error', () => finish(false));
          c.on('close', (code) => finish(code === 0));
        }),
    );
  };

  app.post<{ Body: { on: boolean; type?: 'video/mp4' | 'video/webm'; name?: string; auto?: boolean; file?: string } }>(
    '/api/tutor/recording',
    {
      schema: {
        body: {
          type: 'object',
          required: ['on'],
          additionalProperties: false,
          properties: {
            on: { type: 'boolean' },
            type: { enum: ['video/mp4', 'video/webm'] },
            name: { type: 'string', maxLength: 255 },
            auto: { type: 'boolean' },
            file: { type: 'string', maxLength: 255 },
          },
        },
      },
    },
    async (req, reply) => {
      const b = req.body;
      if (!b.on) {
        const done = b.file ? uploads.get(b.file) : recordingNow();
        if (done) {
          uploads.delete(done.file);
          if (done.kind === 'record') {
            const opponent = await saveTurns(done);
            const file = opponent ? nameAfter(done.file, opponent) : done.file;
            compress(file);
            return reply.send({ recording: null, file });
          }
        }
        return reply.send({ recording: null, file: done?.file ?? null });
      }
      if (!b.name && recordingNow()) return reply.code(409).send({ error: 'recording', message: 'Already recording.' });
      fs.mkdirSync(dir, { recursive: true });
      const d = new Date();
      const file = b.name ? importName(b.name) : `${stamp(d)}.${b.type === 'video/webm' ? 'webm' : 'mp4'}`;
      if (!file) return reply.code(400).send({ error: 'name', message: 'Import a video file (.mp4, .mov, .mkv or .webm).' });
      fs.writeFileSync(path.join(dir, file), '');
      const u: TutorUpload = { file, startedAt: d.toISOString(), bytes: 0, kind: b.name ? 'import' : 'record', ...(b.auto && { auto: true }) };
      uploads.set(file, u);
      // The bitrate to record at: the chosen quality's (the page's MediaRecorder uses it).
      return reply.code(201).send({ recording: u, videoBitsPerSecond: recordingQuality(quality()).recordBps });
    },
  );

  app.post<{ Querystring: { file?: string } }>('/api/tutor/recording/chunk', async (req, reply) => {
    // Only a file being recorded / imported (a stale page can't write elsewhere).
    const u = req.query.file ? uploads.get(req.query.file) : undefined;
    if (!u || !Buffer.isBuffer(req.body)) return reply.code(409).send({ error: 'idle', message: 'Not recording.' });
    fs.appendFileSync(path.join(dir, u.file), req.body);
    u.bytes += req.body.length;
    return reply.code(204).send();
  });

  app.post<{ Body: { on: boolean } }>(
    '/api/tutor/watch',
    { schema: { body: { type: 'object', required: ['on'], additionalProperties: false, properties: { on: { type: 'boolean' } } } } },
    async (req, reply) => {
      if (!req.body.on) {
        watchChild?.kill('SIGTERM');
        return reply.code(202).send({ watch: null });
      }
      if (watch) return reply.code(202).send({ watch });
      const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'sablemetrics-recorder-frames-'));
      const state: TutorWatch = { startedAt: new Date().toISOString(), output: '' };
      watch = state;
      watchDir = frames;
      const child = run(
        ['watch', frames, '--port', String(watchPort)],
        (s) => (state.output = (state.output + s).slice(-MAX_OUTPUT)),
        () => {
          if (watchChild === child) {
            watch = null;
            watchChild = null;
            fs.rmSync(frames, { recursive: true, force: true });
            watchDir = null;
          }
        },
      );
      watchChild = child;
      return reply.code(202).send({ watch: state });
    },
  );

  // The Box team last saved (so a poll only writes when what's read has changed).
  let boxSaved: { key: string; saved: NonNullable<TutorBoxTeam['saved']> } | null = null;
  const saveBox = (box: TutorBoxTeam) => {
    const key = `${box.team}\n${box.paste}`;
    if (boxSaved?.key !== key) {
      const name = (box.team ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '_').trim().slice(0, 60) || 'Box team';
      const file = path.join(dir, 'teams', `${name}.txt`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, box.paste);
      let team: string | null = null;
      try {
        team = opts.onBoxTeam?.(box) ?? null;
      } catch {
        /* the paste file is saved either way */
      }
      boxSaved = { key, saved: { file: path.join('teams', `${name}.txt`), team } };
    }
    box.saved = boxSaved.saved;
  };

  app.get('/api/tutor/watch/state', async (_req, reply) => {
    if (!watch) return reply.code(409).send({ error: 'idle', message: 'The Match Recorder isn’t running.' });
    try {
      const res = await fetch(`http://127.0.0.1:${watchPort}/state`, { signal: AbortSignal.timeout(2000) });
      const st = (await res.json()) as Record<string, unknown>;
      delete st.log; // the page only needs the phase
      const box = st.box as TutorBoxTeam | null | undefined;
      if (box?.team && box.slots.some((s) => s.species)) saveBox(box);
      return reply.send(st);
    } catch {
      return reply.code(503).send({ error: 'starting', message: 'Starting the Match Recorder…' });
    }
  });

  const id = { type: 'integer', minimum: 1, maximum: 2_147_483_647 };
  app.post<{ Body: TutorLiveRequest }>(
    '/api/tutor/live',
    {
      schema: {
        body: {
          type: 'object',
          required: ['on'],
          additionalProperties: false,
          properties: {
            on: { type: 'boolean' },
            practiceOnly: { type: 'boolean' },
            team: { anyOf: [id, { type: 'object' }] },
            format: id,
            source: {
              type: 'object',
              required: ['kind'],
              additionalProperties: false,
              properties: { kind: { enum: ['screen', 'card', 'recording'] }, file: { type: 'string', maxLength: 255 } },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const b = req.body;
      if (!b.on) {
        liveChild?.kill('SIGTERM');
        return reply.code(202).send({ live: null });
      }
      if (b.practiceOnly !== true)
        return reply.code(400).send({
          error: 'opt_in',
          message: 'The Live Tutor is for practice and casual play only, never for ranked or official play: confirm to start.',
        });
      if (live) return reply.code(409).send({ error: 'running', message: 'The Live Tutor is already running.' });
      const source = b.source ?? { kind: 'card' as const };
      const file = source.kind === 'recording' ? recording(source.file) : null;
      if (source.kind === 'recording' && !file)
        return reply.code(400).send({ error: 'recording', message: 'No such recording in the replays folder.' });
      const frames = source.kind === 'screen' ? fs.mkdtempSync(path.join(os.tmpdir(), 'sablemetrics-tutor-frames-')) : null;
      const input = file ? [path.join(dir, file)] : frames ? [frames] : [];
      const args = ['live', ...input, '--practice-only', '--port', String(port), ...teamFormat(b)];
      const state: TutorLive = {
        startedAt: new Date().toISOString(),
        team: typeof b.team === 'number' ? b.team : b.team ? 0 : null, // 0: a Team Builder team sent from the browser
        format: b.format ?? null,
        source: file ? { kind: 'recording', file } : { kind: source.kind === 'screen' ? 'screen' : 'card' },
        output: '',
      };
      framesDir = frames;
      live = state;
      const child = run(
        args,
        (s) => (state.output = (state.output + s).slice(-MAX_OUTPUT)),
        () => {
          if (liveChild === child) {
            live = null;
            liveChild = null;
            if (framesDir) fs.rmSync(framesDir, { recursive: true, force: true });
            framesDir = null;
          }
        },
      );
      liveChild = child;
      return reply.code(202).send({ live: state });
    },
  );

  app.post('/api/tutor/frame', async (req, reply) => {
    const dirs = [framesDir, watchDir].filter((d): d is string => !!d);
    if (!dirs.length || !Buffer.isBuffer(req.body))
      return reply.code(409).send({ error: 'idle', message: 'Nothing is reading the screen.' });
    const n = String(++frameNo).padStart(9, '0');
    for (const d of dirs) {
      const name = path.join(d, n);
      fs.writeFileSync(`${name}.part`, req.body);
      fs.renameSync(`${name}.part`, `${name}.${req.headers['content-type'] === 'image/png' ? 'png' : 'jpg'}`); // complete files only
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { file: string } }>('/api/tutor/recordings/:file/video', async (req, reply) => {
    const file = recording(req.params.file);
    if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
    const full = path.join(dir, file);
    const size = fs.statSync(full).size;
    const type = /\.mov$/i.test(file)
      ? 'video/quicktime'
      : /\.mkv$/i.test(file)
        ? 'video/x-matroska'
        : /\.webm$/i.test(file)
          ? 'video/webm'
          : 'video/mp4';
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    reply.header('Accept-Ranges', 'bytes').type(type);
    if (!m || (!m[1] && !m[2])) return reply.header('Content-Length', size).send(fs.createReadStream(full));
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    return reply
      .code(206)
      .header('Content-Range', `bytes ${start}-${end}/${size}`)
      .header('Content-Length', end - start + 1)
      .send(fs.createReadStream(full, { start, end }));
  });

  app.get('/api/tutor/state', async (_req, reply) => {
    if (!live) return reply.code(409).send({ error: 'idle', message: 'The Live Tutor isn’t running.' });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/state`, { signal: AbortSignal.timeout(2000) });
      return reply.send(await res.json());
    } catch {
      return reply.code(503).send({ error: 'starting', message: 'Waiting for the Live Tutor…' });
    }
  });

  app.post<{ Body: { file: string; team?: TeamRef; format?: number } }>(
    '/api/tutor/review',
    {
      schema: {
        body: {
          type: 'object',
          required: ['file'],
          additionalProperties: false,
          properties: { file: { type: 'string', maxLength: 255 }, team: { anyOf: [id, { type: 'object' }] }, format: id },
        },
      },
    },
    async (req, reply) => {
      if (review && !review.finishedAt)
        return reply.code(409).send({ error: 'running', message: `Already reviewing ${review.file}.` });
      const file = recording(req.body.file);
      if (!file) return reply.code(400).send({ error: 'recording', message: 'No such recording in the replays folder.' });
      const job: TutorReviewJob = { file, startedAt: new Date().toISOString(), finishedAt: null, ok: null, output: '', progress: null };
      review = job;
      run(
        ['log', path.join(dir, file), ...teamFormat(req.body)],
        (s) => {
          // The reader's "progress 42/310 s" and "stage review" lines: how far it has got (shown as a bar).
          for (const m of s.matchAll(/^progress (\d+)\/(\d+) s$/gm)) job.progress = { done: Number(m[1]), total: Number(m[2]), stage: 'read' };
          if (/^stage review$/m.test(s) && job.progress) job.progress = { ...job.progress, done: job.progress.total, stage: 'review' };
          const shown = s.replace(/^(progress \d+\/\d+ s|stage review)\n?/gm, '');
          if (shown) job.output = (job.output + shown).slice(-MAX_OUTPUT);
        },
        (ok) => {
          job.finishedAt = new Date().toISOString();
          job.ok = ok;
        },
      );
      return reply.code(202).send(job);
    },
  );

  app.put<{ Params: { file: string }; Body: { favorite: boolean } }>(
    '/api/tutor/recordings/:file/favorite',
    {
      schema: {
        body: { type: 'object', required: ['favorite'], additionalProperties: false, properties: { favorite: { type: 'boolean' } } },
      },
    },
    async (req, reply) => {
      const file = recording(req.params.file);
      if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
      const fav = favorites();
      if (req.body.favorite) fav.add(file);
      else fav.delete(file);
      saveFavorites(fav);
      return reply.send({ file, favorite: req.body.favorite });
    },
  );

  app.delete<{ Params: { file: string } }>('/api/tutor/recordings/:file', async (req, reply) => {
    const file = recording(req.params.file);
    if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
    const inUse =
      (live?.source.kind === 'recording' && live.source.file === file) ||
      (review?.file === file && !review.finishedAt) ||
      uploads.has(file) ||
      compressing.has(file);
    if (inUse) return reply.code(409).send({ error: 'in_use', message: 'The Live Tutor is using this recording: stop it first.' });
    fs.rmSync(path.join(dir, file), { force: true });
    fs.rmSync(logPath(file), { force: true });
    const fav = favorites();
    if (fav.delete(file)) saveFavorites(fav);
    moveNotes(file, null);
    return reply.code(204).send();
  });

  app.get<{ Params: { file: string } }>('/api/tutor/recordings/:file/log', async (req, reply) => {
    const file = recording(req.params.file);
    if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
    try {
      return reply.send(JSON.parse(fs.readFileSync(logPath(file), 'utf8')));
    } catch {
      return reply.code(404).send({ error: 'no_log', message: 'This recording hasn’t been logged yet.' });
    }
  });

  // ── Turn notes: your notes on moments of a recording, and the review list of every note ──
  app.get('/api/tutor/notes', async () => {
    const all = allNotes();
    const notes = recordings().flatMap((r) => (all[noteKey(r.file)] ?? []).map((n) => ({ ...n, file: r.file, opponent: r.opponent ?? null, result: r.result ?? null })));
    return { notes: notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  });
  app.get<{ Params: { file: string } }>('/api/tutor/recordings/:file/notes', async (req, reply) => {
    const file = recording(req.params.file);
    if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
    return { notes: (allNotes()[noteKey(file)] ?? []).sort((a, b) => a.t - b.t) };
  });
  app.put<{ Params: { file: string }; Body: { notes: TurnNote[] } }>(
    '/api/tutor/recordings/:file/notes',
    {
      schema: {
        body: {
          type: 'object',
          required: ['notes'],
          additionalProperties: false,
          properties: {
            notes: {
              type: 'array',
              maxItems: 500,
              items: {
                type: 'object',
                required: ['id', 't', 'text', 'tags', 'createdAt'],
                additionalProperties: false,
                properties: {
                  id: { type: 'string', maxLength: 40 },
                  t: { type: 'number', minimum: 0 },
                  turn: { type: ['integer', 'null'] },
                  text: { type: 'string', maxLength: 2000 },
                  tags: { type: 'array', maxItems: 8, items: { type: 'string', enum: [...NOTE_TAGS] } },
                  createdAt: { type: 'string', maxLength: 40 },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const file = recording(req.params.file);
      if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
      const all = allNotes();
      all[noteKey(file)] = req.body.notes.map((n) => ({ ...n, turn: n.turn ?? null, text: n.text.trim() })).sort((a, b) => a.t - b.t);
      saveNotes(all);
      return { notes: all[noteKey(file)] ?? [] };
    },
  );


  // ── Clips: a stretch of a recording saved as its own video (Clips/ in the recordings folder) ──
  const clipDir = () => path.join(dir, 'Clips');
  const clipCmd =
    opts.clip ??
    ((input: string, output: string, from: number, length: number) => ({
      cmd: 'ffmpeg',
      // A stream copy: instant and the same on every OS; it starts at the keyframe at or just before `from`.
      args: ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(from), '-i', input, '-t', String(length), '-c', 'copy', '-avoid_negative_ts', 'make_zero', output],
    }));
  const clock = (t: number) => `${Math.floor(t / 60)}m${String(Math.floor(t % 60)).padStart(2, '0')}s`;
  app.post<{ Params: { file: string }; Body: { from: number; to: number; label?: string } }>(
    '/api/tutor/recordings/:file/clip',
    {
      schema: {
        body: {
          type: 'object',
          required: ['from', 'to'],
          additionalProperties: false,
          properties: { from: { type: 'number', minimum: 0 }, to: { type: 'number', minimum: 0 }, label: { type: 'string', maxLength: 60 } },
        },
      },
    },
    async (req, reply) => {
      const file = recording(req.params.file);
      if (!file) return reply.code(404).send({ error: 'recording', message: 'No such recording.' });
      const { from, to } = req.body;
      if (!(to > from) || to - from > 30 * 60) return reply.code(400).send({ error: 'bad_range', message: 'Pick an end after the start, at most 30 minutes long.' });
      const ext = path.extname(file);
      const label = (req.body.label ?? `${clock(from)}-${clock(to)}`).replace(/[^\w .()-]/g, '_').trim();
      fs.mkdirSync(clipDir(), { recursive: true });
      let name = `${file.slice(0, -ext.length)} ${label}${ext}`;
      for (let n = 2; fs.existsSync(path.join(clipDir(), name)); n++) name = `${file.slice(0, -ext.length)} ${label} (${n})${ext}`;
      const out = path.join(clipDir(), name);
      const { cmd, args } = clipCmd(path.join(dir, file), out, from, to - from);
      const ok = await new Promise<boolean>((resolve) => {
        const c = spawn(cmd, args, { stdio: 'ignore' });
        c.on('error', () => resolve(false));
        c.on('close', (code) => resolve(code === 0));
      });
      if (!ok || !fs.existsSync(out) || !fs.statSync(out).size) {
        fs.rmSync(out, { force: true });
        return reply.code(500).send({ error: 'clip_failed', message: 'The clip couldn’t be made (ffmpeg failed).' });
      }
      return { clip: name };
    },
  );
  app.get<{ Params: { name: string } }>('/api/tutor/clips/:name', async (req, reply) => {
    const name = path.basename(req.params.name);
    const file = path.join(clipDir(), name);
    if (name !== req.params.name || !VIDEO.test(name) || !fs.existsSync(file)) return reply.code(404).send({ error: 'clip', message: 'No such clip.' });
    return reply
      .header('Content-Type', name.endsWith('.webm') ? 'video/webm' : 'video/mp4')
      .header('Content-Disposition', `attachment; filename="${name.replace(/"/g, '')}"`)
      .send(fs.createReadStream(file));
  });


  // ── Stream overlay (#/overlay, an OBS Browser Source): only what the screen already shows, read by the Match
  // Recorder's detector: the phase, the turn, team preview, each side's Pokémon in play with their HP as read, and how
  // many are left. No advice of any kind.
  app.get('/api/tutor/overlay', async () => {
    const idle = { phase: 'idle' as const, turn: 0, opponent: null, preview: { you: [], foe: [] }, you: null, foe: null };
    if (!watch) return idle;
    try {
      const res = await fetch(`http://127.0.0.1:${watchPort}/state`, { signal: AbortSignal.timeout(1500) });
      return overlayOf((await res.json()) as Record<string, unknown>);
    } catch {
      return idle;
    }
  });

}
