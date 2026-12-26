/**
 * DLSS on the live picture: runs the helper (native/dlss, --live), passes it the page's capture frames and gives the page an
 * address to fetch the finished ones from. One at a time: a new start replaces the last.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ipcMain, type IpcMainEvent, type MessagePortMain } from 'electron';

const ALLOWED = /^(in|out)=\d{2,4}x\d{2,4}$|^matrix=(601|709)$|^range=(limited|full)$|^(sr|motion|nr|nrmask)=[01]$|^nrstyle=[0-2]$|^preset=\d{1,2}$|^(sharpen|nrintensity|nrtone|nrstructure|nrskin)=[0-9.]{1,8}$|^fg=[0-3]$/;

/** The page's helper arguments, only the ones it may set. */
export const checkArgs = (args: unknown): string[] => (Array.isArray(args) ? args.filter((a): a is string => typeof a === 'string' && ALLOWED.test(a)) : []);

/** A message to the helper: [type u8][length u32 LE][body]. */
export const message = (type: 'F' | 'S', ...body: Uint8Array[]) => {
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(body.reduce((n, b) => n + b.length, 0), 1);
  return [head, ...body];
};

export function dlssLive() {
  if (process.platform !== 'win32') return;
  let running: { child: ChildProcess; port: MessagePortMain } | null = null;
  const stop = () => {
    running?.child.kill();
    running?.port.close();
    running = null;
  };
  ipcMain.on('dlss:stop', stop);
  ipcMain.on('dlss:start', async (e: IpcMainEvent, args: unknown) => {
    stop();
    const port = e.ports[0];
    if (!port) return;
    const { dlssDir } = await import('../../server/src/dlss');
    const token = randomUUID();
    const child = spawn('profeye-dlss', ['--live', `token=${token}`, `dll=${dlssDir()}`, ...checkArgs(args)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const me = { child, port };
    running = me;
    e.sender.off('destroyed', stop).once('destroyed', stop); // one, however often it starts
    const send = (parts: Uint8Array[]) => {
      if (child.stdin!.writable) for (const p of parts) child.stdin!.write(p);
    };
    child.stdin!.on('error', () => {});
    port.on('message', ({ data }) => {
      if (typeof data === 'string') return send(message('S', Buffer.from(checkArgs(data.split(' ')).join(' '))));
      const frame = data as ArrayBuffer;
      // Behind (over two frames waiting): drop this one, so the picture stays current.
      if (!(frame instanceof ArrayBuffer) || child.stdin!.writableLength > frame.byteLength * 2) return;
      send(message('F', new Uint8Array(frame)));
    });
    port.start();

    let err = '';
    child.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-600)));
    const ended = (why: string) => {
      if (running !== me) return;
      running = null;
      port.postMessage({ error: why });
      port.close();
    };
    child.on('error', (x) => ended(x.message));
    child.on('close', () => ended(err.trim() || 'it closed unexpectedly.'));

    // Its only output: the port it gives its frames on, to the page itself.
    child.stdout!.once('data', (d: Buffer) => running === me && port.postMessage({ url: `http://127.0.0.1:${Number(d)}/${token}` }));
  });
}
