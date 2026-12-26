/**
 * The page's link to the DLSS helper (dlssLive.ts), Windows only: `window.profeyeDlss`. The page's frames go
 * over a message port, which also says where to fetch the finished ones.
 */
import { contextBridge, ipcRenderer } from 'electron';

if (process.platform === 'win32') {
  contextBridge.exposeInMainWorld('profeyeDlss', {
    /** Start the helper with these arguments. The page then gets a 'profeye-dlss-port' message with the port. */
    start: (args: string[]) => {
      const { port1, port2 } = new MessageChannel();
      ipcRenderer.postMessage('dlss:start', args, [port1]);
      window.postMessage('profeye-dlss-port', window.location.origin, [port2]);
    },
    stop: () => ipcRenderer.send('dlss:stop'),
  });
}
