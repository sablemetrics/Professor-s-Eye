import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { TutorOptions } from './routes/tutor';
import { DATA_DIR, REPO_ROOT } from './paths';

/**
 * DLSS on video (Windows with a GeForce RTX card): the helper native/dlss (profeye-dlss.exe, on PATH beside ffmpeg) does the
 * work. Here: what this computer can do (GET /api/capabilities), the settings as the helper takes them, and exporting a
 * recording (ffmpeg → helper → ffmpeg). The live picture is app/src/dlssLive.ts. Recordings are never changed.
 */
export interface DlssSettings {
  /** The output's height: the source's own (DLSS then only cleans edges), 1440 or 2160. */
  height: 0 | 1440 | 2160;
  /** Super Resolution on; off leaves a plain resize (for frame generation or sharpening alone). */
  upscale: boolean;
  /** The Super Resolution model: 0 the DLL's own choice, else NGX's preset number. */
  model: number;
  /** Follow movement between frames (estimated from the picture). */
  motion: boolean;
  /** 0–1, after DLSS. */
  sharpen: number;
  /** Frames a second to generate up to; 0 off. */
  fps: 0 | 60 | 120 | 180;
  /** DLSS 5 (neural rendering), with the user's own nvngx_dlssnr.dll. */
  neural: boolean;
  neuralStyle: 0 | 1 | 2;
  /** Each 0–1. */
  neuralIntensity: number;
  neuralTone: number;
  neuralStructure: number;
  neuralSkin: number;
  neuralMask: boolean;
}
const unit = { type: 'number', minimum: 0, maximum: 1 } as const;
export const DLSS_SCHEMA = {
  type: 'object',
  required: ['height', 'upscale', 'model', 'motion', 'sharpen', 'fps', 'neural', 'neuralStyle', 'neuralIntensity', 'neuralTone', 'neuralStructure', 'neuralSkin', 'neuralMask'],
  additionalProperties: false,
  properties: {
    height: { enum: [0, 1440, 2160] },
    upscale: { type: 'boolean' },
    model: { enum: [0, 5, 6, 10, 11, 12, 13] },
    motion: { type: 'boolean' },
    sharpen: unit,
    fps: { enum: [0, 60, 120, 180] },
    neural: { type: 'boolean' },
    neuralStyle: { enum: [0, 1, 2] },
    neuralIntensity: unit,
    neuralTone: unit,
    neuralStructure: unit,
    neuralSkin: unit,
    neuralMask: { type: 'boolean' },
  },
} as const;

export interface DlssInfo {
  /** Super Resolution works here. */
  available: boolean;
  /** The highest `fps` setting (0: no frame generation on this card). */
  maxFps: number;
  /** DLSS 5 works here (the user has added its DLL). */
  neural: boolean;
  gpu: string;
  /** Why not, when it isn't available (empty without an NVIDIA card: nothing to show then). */
  reason: string;
  /** Where the DLLs go. */
  folder: string;
}
const NONE: DlssInfo = { available: false, maxFps: 0, neural: false, gpu: '', reason: '', folder: '' };
const HELPER = 'profeye-dlss';

/** The folder with NVIDIA's DLLs: PROFEYE_DLSS_DIR, dlss/ in the project, or dlss/ in the app's data folder (the packaged app's; also the one to name when no folder has them). */
export const dlssDir = () =>
  [process.env.PROFEYE_DLSS_DIR, path.join(REPO_ROOT, 'dlss'), path.join(DATA_DIR, 'dlss')].find((d) => d && fs.existsSync(path.join(d, 'nvngx_dlss.dll'))) ?? path.join(DATA_DIR, 'dlss');

let probed: Promise<DlssInfo> | null = null;
/** Asks the helper what the card, the driver and the DLLs can do (once a run). */
export function dlssInfo(): Promise<DlssInfo> {
  const dir = dlssDir();
  if (process.platform !== 'win32') return Promise.resolve(NONE);
  return (probed ??= new Promise((resolve) => {
    execFile(HELPER, ['--probe', `dll=${dir}`], { timeout: 20_000, windowsHide: true }, (_e, out) => {
      try {
        const j = JSON.parse(out) as { gpu: string; superResolution: boolean; frameGeneration: number; neural: boolean; reason: string };
        // A 30 fps game in a 60 Hz signal: 60 needs 2 frames shown per new one, 120 needs 4 and 180 needs 6. Cards that
        // make fewer still give 60 and 120 (some places repeat, evenly).
        const maxFps = j.frameGeneration >= 6 ? 180 : j.frameGeneration >= 2 ? 120 : 0;
        resolve({ available: j.superResolution, maxFps: j.superResolution ? maxFps : 0, neural: j.superResolution && j.neural, gpu: j.gpu, reason: j.gpu ? j.reason : '', folder: dir });
      } catch {
        resolve(NONE); // no helper in this build
      }
    });
  }));
}

/** The output size: the height asked for at the source's shape, never smaller than the source or over 3× (DLSS's limit). */
export function dlssSize(w: number, h: number, height: DlssSettings['height']): { width: number; height: number } {
  const scale = Math.min(3, Math.max(1, (height || h) / h));
  const even = (n: number) => Math.round(n / 2) * 2;
  return { width: even(w * scale), height: even(h * scale) };
}

/** The helper's arguments for these settings and sizes. */
export function dlssArgs(s: DlssSettings, w: number, h: number, matrix: '601' | '709'): string[] {
  const out = dlssSize(w, h, s.height);
  return [`in=${w}x${h}`, `out=${out.width}x${out.height}`, `matrix=${matrix}`, ...dlssTuning(s)];
}
/** The settings that can change while it runs. */
export const dlssTuning = (s: DlssSettings) => [
  `sr=${s.upscale ? 1 : 0}`, `preset=${s.model}`, `motion=${s.motion ? 1 : 0}`, `sharpen=${s.sharpen}`, `fg=${s.fps / 60}`,
  `nr=${s.neural ? 1 : 0}`, `nrstyle=${s.neuralStyle}`, `nrintensity=${s.neuralIntensity}`, `nrtone=${s.neuralTone}`, `nrstructure=${s.neuralStructure}`, `nrskin=${s.neuralSkin}`, `nrmask=${s.neuralMask ? 1 : 0}`,
];

interface Source { width: number; height: number; duration: number; matrix: '601' | '709' }
const probeVideo = (file: string) =>
  new Promise<Source>((resolve, reject) =>
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,color_space:format=duration', '-of', 'json', file],
      { timeout: 20_000, windowsHide: true }, (e, out) => {
        try {
          if (e) throw e;
          const j = JSON.parse(out) as { streams: { width: number; height: number; color_space?: string }[]; format: { duration?: string } };
          const v = j.streams[0]!;
          resolve({ width: v.width & ~1, height: v.height & ~1, duration: Number(j.format.duration) || 0, matrix: /170m|470bg|601/.test(v.color_space ?? '') ? '601' : '709' });
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }),
  );

/** Runs `input` through DLSS into `output` (HEVC .mp4, the sound copied). Rejects with a message to show. */
export const exportDlss: NonNullable<TutorOptions['dlss']> = (input, output, settings, onProgress) => {
  const children: ReturnType<typeof spawn>[] = [];
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    for (const c of children) c.kill();
  };
  const work = async () => {
    const dir = dlssDir();
    const v = await probeVideo(input);
    if (cancelled) throw new Error('Cancelled.');
    const size = dlssSize(v.width, v.height, settings.height);
    const quiet = ['-hide_banner', '-loglevel', 'error'];
    const raw = ['-f', 'rawvideo', '-pix_fmt', 'nv12'];
    const fps = settings.fps || 60;
    const colour = v.matrix === '601' ? 'smpte170m' : 'bt709';
    // Read at a steady 60 (browser recordings have uneven frame times): repeats cost nothing, the helper skips them.
    const read = spawn('ffmpeg', [...quiet, '-i', input, '-map', '0:v:0', '-vf', `fps=60,crop=${v.width}:${v.height}:0:0,scale=out_range=tv`, ...raw, 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const dlss = spawn(HELPER, ['--export', `dll=${dir}`, ...dlssArgs(settings, v.width, v.height, v.matrix)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const write = spawn('ffmpeg', [...quiet, '-y', '-progress', 'pipe:1', ...raw, '-s', `${size.width}x${size.height}`, '-r', String(fps), '-i', 'pipe:0',
      '-i', input, '-map', '0:v:0', '-map', '1:a?', '-c:a', 'copy', '-c:v', 'hevc_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', '21', '-b:v', '0', '-tag:v', 'hvc1',
      '-colorspace', colour, '-color_primaries', colour, '-color_trc', colour, '-color_range', 'tv', '-movflags', '+faststart', '-f', 'mp4', output],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    children.push(read, dlss, write);
    // One stopping early closes the pipes of the others: the exit codes below tell.
    for (const s of [read.stdout, dlss.stdin, dlss.stdout, write.stdin]) s.on('error', () => {});
    read.stdout.pipe(dlss.stdin);
    dlss.stdout.pipe(write.stdin);
    write.stdout.on('data', (d: Buffer) => {
      const us = [...d.toString().matchAll(/^out_time_us=(\d+)/gm)].pop();
      if (us && v.duration) onProgress(Math.min(1, Number(us[1]) / 1e6 / v.duration));
    });
    const end = (c: ReturnType<typeof spawn>, name: string) =>
      new Promise<string | null>((resolve) => {
        let err = '';
        c.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-600)));
        c.on('error', (e) => resolve(`${name}: ${e.message}`));
        c.on('close', (code) => {
          if (code === 0) return resolve(null);
          for (const o of children) if (o !== c) o.kill(); // no half-finished video that looks whole
          resolve(`${name}: ${err.trim() || `stopped (${code})`}`);
        });
      });
    // The helper's own message first: when it stops, ffmpeg's errors are only the closed pipes.
    const [d, r, w] = await Promise.all([end(dlss, 'DLSS'), end(read, 'Reading the video'), end(write, 'Writing the video')]);
    if (cancelled) throw new Error('Cancelled.');
    const failed = [d, r, w].filter(Boolean) as string[];
    if (failed.length) throw new Error(failed.find((m) => !/stopped \(null\)/.test(m)) ?? failed[0]);
  };
  return { done: work(), cancel };
};

/** GET /api/capabilities: features that need one OS or hardware; the page shows their controls only when they're here. */
export function capabilityRoutes(app: FastifyInstance, info: () => Promise<DlssInfo> = dlssInfo) {
  app.get('/api/capabilities', async () => ({ dlss: await info() }));
}
