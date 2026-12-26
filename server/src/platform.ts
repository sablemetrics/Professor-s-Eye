import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import type { TutorOptions } from './routes/tutor';
import { REPO_ROOT } from './paths';

/**
 * The OS-specific steps of the recordings API (server/src/routes/tutor.ts, shared with Sablemetrics,
 * takes each one as an option; its defaults are the Mac's). macOS, Windows and Linux here; the app
 * (app/src/main.ts) replaces `open` / `chooseFolder` with Electron's own.
 *
 * ffmpeg / ffprobe are found on PATH: the app puts its bundled copies first (ffmpeg-static,
 * ffprobe-static), so the screen reader (Python) finds the same ones.
 */
export type Os = 'darwin' | 'win32' | 'linux';
export const currentOs = (): Os => (process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux');

/** The screen reader's Python: PROFEYE_PYTHON, else sim/.venv (bin/python, or Scripts\python.exe on Windows). */
export function pythonPath(root = REPO_ROOT, os: Os = currentOs()): string {
  if (process.env.PROFEYE_PYTHON) return process.env.PROFEYE_PYTHON;
  return os === 'win32' ? path.join(root, 'sim', '.venv', 'Scripts', 'python.exe') : path.join(root, 'sim', '.venv', 'bin', 'python');
}

/** NVIDIA's encoder at its best quality: as good as x265 at these bitrates (picture and readable text), at a tenth of the CPU. */
const NVENC = ['-c:v', 'hevc_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', '-spatial-aq', '1', '-temporal-aq', '1',
  '-rc-lookahead', '32', '-bf', '4', '-b_ref_mode', 'middle'];
let nvenc: boolean | null = null;
/** Whether the card here can do that: tries it on a few black frames, once a run (older cards lack some of it). */
export const hasNvenc = () =>
  (nvenc ??= spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:r=60:d=0.2', ...NVENC, '-f', 'null', '-'],
    { stdio: 'ignore', timeout: 10_000, windowsHide: true }).status === 0);

/**
 * Compressing a finished recording to HEVC (~2 Mbit/s, seekable) while the next match is played: the Mac's hardware
 * encoder there (as Sablemetrics does), an NVIDIA card's elsewhere, else x265 in software on a quarter of the processor
 * (left alone it takes all of it, for longer than the break between two matches).
 */
export function compressCommand(os: Os = currentOs(), nvidia: () => boolean = hasNvenc): NonNullable<TutorOptions['compress']> {
  // HEVC at the Recording quality setting's bitrate (capped at 1.25×).
  return (input, output, kbps) => {
    const rate = ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.25)}k`, '-bufsize', `${Math.round(kbps * 2.5)}k`];
    const video =
      os === 'darwin'
        ? ['-c:v', 'hevc_videotoolbox', ...rate]
        : nvidia()
          ? [...NVENC, ...rate]
          : ['-c:v', 'libx265', '-preset', 'faster', ...rate, '-x265-params', `log-level=error:pools=${Math.max(2, availableParallelism() >> 2)}`];
    return {
      cmd: 'ffmpeg',
      args: ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, ...video, '-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart', '-f', 'mp4', output],
    };
  };
}

/** Opening the save folder in the OS's file manager. */
export function openCommand(os: Os = currentOs()): NonNullable<TutorOptions['open']> {
  return (dir) => (os === 'darwin' ? { cmd: 'open', args: [dir] } : os === 'win32' ? { cmd: 'explorer', args: [dir] } : { cmd: 'xdg-open', args: [dir] });
}

/** A folder picker without Electron: the Mac's Finder dialog, zenity on Linux, PowerShell on Windows. */
export function chooseFolderDefault(os: Os = currentOs()): NonNullable<TutorOptions['chooseFolder']> {
  const [cmd, args] =
    os === 'darwin'
      ? ['osascript', ['-e', 'POSIX path of (choose folder with prompt "Save match recordings in:")']]
      : os === 'win32'
        ? ['powershell', ['-NoProfile', '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; ' +
          '$d.Description = "Save match recordings in:"; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }']]
        : ['zenity', ['--file-selection', '--directory', '--title=Save match recordings in:']];
  return () =>
    new Promise((resolve) => {
      const c = spawn(cmd as string, args as string[]);
      let out = '';
      c.stdout.on('data', (d: Buffer) => (out += d.toString()));
      c.on('close', (code) => {
        const dir = out.trim().replace(/[\\/]$/, '');
        resolve(code === 0 && dir && fs.existsSync(dir) ? dir : null);
      });
      c.on('error', () => resolve(null));
    });
}
