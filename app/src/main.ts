/**
 * Professor's Eye's main process (Electron): runs the local server (server/src/app.ts: the recordings API
 * shared with Sablemetrics, plus the built web app) on 127.0.0.1 and shows it in a window. The window is
 * the Switch screen (the capture card through the page's camera access), Match Recorder and Match Viewer.
 *
 *   resources   sim/ (the screen reader), web/dist, bin/ (ffmpeg, ffprobe for this OS)
 *   data        the app's user data folder: recordings (unless you choose another folder), settings,
 *               and the reader's Python environment (reader.ts)
 *
 * --smoke opens, loads, reports and quits (a packaging / CI check).
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app, BrowserWindow, dialog, session, shell, systemPreferences } from 'electron';
import { dlssLive } from './dlssLive';
import { ensureReader } from './reader';

const DIST = __dirname.replace(/app\.asar([\\/]|$)/, 'app.asar.unpacked$1');
/** sim/ and web/dist: packaged under resources/profeye, else the repository. */
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'profeye') : path.resolve(__dirname, '..', '..');
const smoke = process.argv.includes('--smoke');
let win: BrowserWindow | null = null;

// Chromium windows flicker on some Windows PCs with high or variable refresh rate screens (NVIDIA RTX cards mostly; Claude's
// own desktop app too: github.com/anthropics/claude-code/issues/79220). Presenting without DirectComposition avoids it.
if (process.platform === 'win32') app.commandLine.appendSwitch('disable-direct-composition');

function setEnvironment() {
  // Its data lives in the shared save folder (server/src/dataFolder.ts, ~/Documents/Sablemetrics/ProfessorsEye); the user
  // data folder keeps only caches (the reader's Python environment) and the old data, moved in on first launch.
  const data = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(data, { recursive: true });
  process.env.PROFEYE_ROOT = ROOT;
  process.env.PROFEYE_LEGACY_DIR = data;
  // The bundled ffmpeg / ffprobe first on PATH, for the server and the screen reader alike.
  const bin = path.join(DIST, 'bin');
  if (fs.existsSync(bin)) process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
  return data;
}

/** The reader's Python: the repository's sim/.venv in development, else the app's own environment. */
async function readerPython(data: string): Promise<string | null> {
  const dev = path.join(ROOT, 'sim', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (!app.isPackaged && fs.existsSync(dev)) return dev;
  return ensureReader(path.join(data, 'reader-venv'), path.join(ROOT, 'sim', 'requirements.txt'), (s) => console.log(s.trim()));
}

function allowCapture() {
  // The Switch screen is the capture card as a camera (and its sound as a microphone): this app only. The Copy buttons may
  // write to the clipboard; nothing reads it.
  const allowed = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  if (process.platform === 'darwin') {
    void systemPreferences.askForMediaAccess('camera');
    void systemPreferences.askForMediaAccess('microphone');
  }
}

async function start() {
  const data = setEnvironment();
  const python = await readerPython(data);
  if (python) process.env.PROFEYE_PYTHON = python;
  // After the environment is set: the server reads it as it loads.
  const { prepareDataFolder } = await import('../../server/src/dataMigration');
  prepareDataFolder();
  const { buildServer } = await import('../../server/src/app');
  const server = buildServer({
    web: path.join(ROOT, 'web', 'dist'),
    version: app.getVersion(),
    tutor: {
      chooseFolder: async () => {
        const r = await dialog.showOpenDialog(win!, { title: 'Save match recordings in', properties: ['openDirectory', 'createDirectory'] });
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
    },
  });
  // 3002 when it's free, so the stream overlay's address (#/overlay, an OBS Browser Source) stays the same between launches.
  const free = await new Promise<boolean>((done) => {
    const probe = net.createServer().once('error', () => done(false));
    probe.once('listening', () => probe.close(() => done(true))).listen(3002, '127.0.0.1');
  });
  const address = await server.listen({ host: '127.0.0.1', port: free ? 3002 : 0 });
  (await import('../../server/src/gameData')).pullIfDue(); // the published database's game data, when missing or not checked lately
  allowCapture();
  dlssLive();

  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "Professor's Eye",
    backgroundColor: '#17121f',
    // Not slowed down behind other windows or minimized: Auto-record and Streamer Mode's covers for the other windows run in this page.
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs'), backgroundThrottling: false },
  });
  // The stream window and the pop-out are opened by the page (about:blank, then drawn into): allowed;
  // links elsewhere open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url.startsWith(address)) return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: '#000000', autoHideMenuBar: true } };
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  await win.loadURL(`${address}/#/tools/recorder`);

  if (smoke) {
    const title = await win.webContents.executeJavaScript('document.title');
    const profeye = await (await fetch(`${address}/api/profeye`)).json();
    console.log(JSON.stringify({ smoke: 'ok', title, address, profeye }));
    await server.close();
    app.quit();
  }
}

app.whenReady().then(start, (e) => {
  console.error(e);
  app.exit(1);
});
app.on('window-all-closed', () => app.quit());
