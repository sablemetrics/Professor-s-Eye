import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useApi } from './api';
import { load, save } from './storage';

/** The DLSS settings (server/src/dlss.ts has the same shape and checks it); `on` is the switch for every video shown. */
export interface DlssSettings {
  height: 0 | 1440 | 2160;
  upscale: boolean;
  model: number;
  motion: boolean;
  sharpen: number;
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
export interface DlssInfo {
  available: boolean;
  maxFps: number;
  /** DLSS 5: the user has added its DLL. */
  neural: boolean;
  folder: string;
  gpu: string;
  reason: string;
  /** The app's window can show it live (a browser can't: exports only). */
  live: boolean;
}
export const DLSS_DEFAULTS: DlssSettings = { height: 1440, upscale: true, model: 0, motion: true, sharpen: 0, fps: 0,
  neural: false, neuralStyle: 0, neuralIntensity: 1, neuralTone: 1, neuralStructure: 1, neuralSkin: 1, neuralMask: true };
const KEY = 'sablemetrics.dlss.live'; // from when only the live picture had them

/** Remembered settings; anything missing or not a valid choice (an older version's) falls back to the default. */
export function cleanDlss(v: unknown): DlssSettings & { on: boolean } {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const pick = <T,>(x: unknown, from: readonly T[], d: T) => (from.includes(x as T) ? (x as T) : d);
  const unit = (k: 'sharpen' | 'neuralIntensity' | 'neuralTone' | 'neuralStructure' | 'neuralSkin') =>
    typeof o[k] === 'number' && Number.isFinite(o[k]) ? Math.min(1, Math.max(0, o[k])) : DLSS_DEFAULTS[k];
  return {
    on: o.on === true,
    height: pick(o.height, [0, 1440, 2160] as const, DLSS_DEFAULTS.height),
    upscale: pick(o.upscale, [true, false], DLSS_DEFAULTS.upscale),
    model: pick(o.model, DLSS_MODELS.map((m) => m.value), DLSS_DEFAULTS.model),
    motion: pick(o.motion, [true, false], DLSS_DEFAULTS.motion),
    sharpen: unit('sharpen'),
    fps: pick(o.fps, [0, 60, 120, 180] as const, DLSS_DEFAULTS.fps),
    neural: pick(o.neural, [true, false], DLSS_DEFAULTS.neural),
    neuralStyle: pick(o.neuralStyle, [0, 1, 2] as const, DLSS_DEFAULTS.neuralStyle),
    neuralIntensity: unit('neuralIntensity'),
    neuralTone: unit('neuralTone'),
    neuralStructure: unit('neuralStructure'),
    neuralSkin: unit('neuralSkin'),
    neuralMask: pick(o.neuralMask, [true, false], DLSS_DEFAULTS.neuralMask),
  };
}
export const DLSS_MODELS = [
  { value: 0, label: 'Automatic' },
  { value: 13, label: 'M (transformer, newest)' },
  { value: 12, label: 'L (transformer, newest, for big upscales)' },
  { value: 11, label: 'K (transformer)' },
  { value: 10, label: 'J (transformer)' },
  { value: 6, label: 'F (older, CNN)' },
  { value: 5, label: 'E (older, CNN)' },
];
export function savedDlss() {
  try {
    return cleanDlss(JSON.parse(load(KEY) ?? '{}'));
  } catch {
    return cleanDlss({});
  }
}
export const saveDlss = (s: DlssSettings & { on: boolean }) => save(KEY, JSON.stringify(s));
/** The settings as this computer can run them. */
export const usableDlss = (info: DlssInfo, { on: _, ...s }: DlssSettings & { on: boolean }): DlssSettings => ({
  ...s,
  fps: Math.min(s.fps, info.maxFps) as DlssSettings['fps'],
  neural: s.neural && info.neural,
});
/** The settings in a few words. */
export function dlssSummary(s: DlssSettings): string {
  const parts = [s.height ? (s.height === 2160 ? '4K' : `${s.height}p`) : 'Same size'];
  if (s.upscale) parts.push('Super Resolution');
  if (s.fps) parts.push(`up to ${s.fps} fps`);
  if (s.sharpen) parts.push(`sharpening ${Math.round(s.sharpen * 100)}%`);
  if (s.neural) parts.push('DLSS 5');
  return parts.join(', ');
}

/** A finished frame: NV12, place `at` of `of` in the last `gap` input frames. */
interface Finished { frame: Uint8Array<ArrayBuffer>; at: number; of: number; gap: number; ms: number }
interface Bridge {
  start(args: string[]): void;
  stop(): void;
}
const bridge = () => (typeof window === 'undefined' ? undefined : (window as unknown as { profeyeDlss?: Bridge }).profeyeDlss);

/** What DLSS can do here; null when it can't (the controls are then hidden), unless a file in its folder is the reason. */
export function useDlssInfo(): DlssInfo | null {
  const { data } = useApi<{ dlss: Omit<DlssInfo, 'live'> }>('/api/capabilities');
  return data?.dlss.available || data?.dlss.reason ? { ...data.dlss, live: !!bridge() } : null;
}

const tuning = (s: DlssSettings) => [`sr=${s.upscale ? 1 : 0}`, `preset=${s.model}`, `motion=${s.motion ? 1 : 0}`, `sharpen=${s.sharpen}`, `fg=${s.fps / 60}`,
  `nr=${s.neural ? 1 : 0}`, `nrstyle=${s.neuralStyle}`, `nrintensity=${s.neuralIntensity}`, `nrtone=${s.neuralTone}`, `nrstructure=${s.neuralStructure}`, `nrskin=${s.neuralSkin}`, `nrmask=${s.neuralMask ? 1 : 0}`];
/** The output size, as the server's dlssSize: never smaller than the source, or over 3×. */
export function dlssSize(w: number, h: number, height: number) {
  const scale = Math.min(3, Math.max(1, (height || h) / h));
  const even = (n: number) => Math.round(n / 2) * 2;
  return { width: even(w * scale), height: even(h * scale) };
}

/** A frame's pixels as tightly packed NV12 (the helper's input). */
async function nv12(frame: VideoFrame, w: number, h: number): Promise<ArrayBuffer> {
  const rect = { x: frame.visibleRect!.x, y: frame.visibleRect!.y, width: w, height: h };
  const size = w * h;
  const out = new Uint8Array(size * 1.5);
  if (frame.format === 'NV12') await frame.copyTo(out, { rect, layout: [{ offset: 0, stride: w }, { offset: size, stride: w }] });
  else if (frame.format === 'I420') {
    const planes = new Uint8Array(size * 1.5);
    const c = size / 4;
    await frame.copyTo(planes, { rect, layout: [{ offset: 0, stride: w }, { offset: size, stride: w / 2 }, { offset: size + c, stride: w / 2 }] });
    out.set(planes.subarray(0, size));
    for (let i = 0, o = size; i < c; i++) {
      out[o++] = planes[size + i]!;
      out[o++] = planes[size + c + i]!;
    }
  } else throw new Error(`This video’s picture format (${frame.format ?? 'unknown'}) can’t go through DLSS.`);
  return out.buffer;
}

export interface DlssState {
  /** The processed picture is showing. */
  on: boolean;
  size: { width: number; height: number } | null;
  /** The GPU's time for the last frame. */
  ms: number | null;
  error: string | null;
}
const OFF: DlssState = { on: false, size: null, ms: null, error: null };

/** A stream's frames (a copy of its video track). `stop` ends them. */
function streamFrames(stream: MediaStream) {
  const track = stream.getVideoTracks()[0]!.clone();
  const Processor = (window as unknown as { MediaStreamTrackProcessor: new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> } }).MediaStreamTrackProcessor;
  const reader = new Processor({ track }).readable.getReader();
  return {
    next: async () => (await reader.read()).value ?? null,
    stop: () => {
      void reader.cancel().catch(() => {});
      track.stop();
    },
  };
}

/** The helper's output, cut into frames: [length u32][at u32][of u32][gap u32][ms f32][NV12]. Ends with the stream. Exported for tests. */
export async function readFinished(body: ReadableStream<Uint8Array<ArrayBuffer>>, each: (f: Finished) => void) {
  const reader = body.getReader({ mode: 'byob' });
  const read = async (length: number) => {
    let to = new Uint8Array(length); // read straight into place: a 4K frame is 12 MB
    for (let got = 0; got < length; ) {
      const { value, done } = await reader.read(to.subarray(got));
      if (done || !value) return null;
      got += value.length;
      to = new Uint8Array(value.buffer);
    }
    return to;
  };
  for (;;) {
    const head = await read(20);
    if (!head) return;
    const v = new DataView(head.buffer);
    const frame = await read(v.getUint32(0, true));
    if (!frame) return;
    each({ frame, at: v.getUint32(4, true), of: v.getUint32(8, true), gap: v.getUint32(12, true), ms: v.getFloat32(16, true) });
  }
}

const SETTLED = 300; // ms
/**
 * The frames a video element shows, playing or jumped to. Once it has been still for a moment its last frame comes again: the
 * helper drops frames when it's behind, and a paused picture must be the right one.
 */
function videoFrames(v: HTMLVideoElement) {
  let stopped = false;
  let still = false; // the last frame came again already
  let end = () => {};
  return {
    next: async (): Promise<VideoFrame | null> => {
      for (;;) {
        await new Promise<void>((resolve) => {
          const id = v.requestVideoFrameCallback(() => (clearTimeout(t), (still = false), resolve()));
          const t = setTimeout(() => (v.cancelVideoFrameCallback(id), (still = true), resolve()), still ? 1e9 : SETTLED);
          end = () => (v.cancelVideoFrameCallback(id), clearTimeout(t), resolve());
        });
        if (stopped) return null;
        if (v.readyState >= 2) return new VideoFrame(v);
        still = false; // nothing loaded yet: look again
      }
    },
    stop: () => {
      stopped = true;
      end();
    },
  };
}

/**
 * Runs a video (the capture card's stream, or a player's; null: off) through DLSS onto `canvas`. The source itself isn't
 * touched, so recordings stay as the card sends them. If DLSS stops, the plain video shows again. `view` is the ref for a canvas
 * in another window that shows the same; `drawn` counts the pictures shown (the FPS counter).
 */
export function useDlss(source: MediaStream | RefObject<HTMLVideoElement | null> | null, canvas: RefObject<HTMLCanvasElement | null>, settings: DlssSettings): DlssState & { view: (c: HTMLCanvasElement) => () => void; drawn: RefObject<number> } {
  const [state, setState] = useState<DlssState>(OFF);
  const views = useRef(new Set<HTMLCanvasElement>());
  const drawn = useRef(0);
  const show = useRef(() => {}); // draws the frame whose time has come
  const view = useCallback((c: HTMLCanvasElement) => {
    // Each window keeps time by its own screen, so the picture goes on while another one is minimised.
    const win = c.ownerDocument.defaultView!;
    let raf = 0;
    const loop = () => (show.current(), (raf = win.requestAnimationFrame(loop)));
    views.current.add(c);
    loop();
    return () => (views.current.delete(c), win.cancelAnimationFrame(raf));
  }, []);
  const port = useRef<MessagePort | null>(null);
  const latest = useRef(settings);
  latest.current = settings;
  const height = settings.height;
  const tune = tuning(settings).join(' ');
  useEffect(() => port.current?.postMessage(tune), [tune]); // these change while it runs; a new size starts it again

  useEffect(() => {
    const api = bridge();
    const from = source instanceof MediaStream ? source.getVideoTracks().length && streamFrames(source) : source?.current && videoFrames(source.current);
    const el = canvas.current;
    if (!api || !from || !el) {
      if (from) from.stop();
      return setState(OFF);
    }
    let alive = true;
    let shown = false;
    let queue: { frame: VideoFrame; due: number }[] = [];
    let raf = 0;
    let base = 0; // when the group of frames now arriving began
    let told = 0;
    let out = { width: 0, height: 0 };
    let matrix: 'bt709' | 'smpte170m' = 'bt709';
    let gotPort = () => {};
    let fetching = new AbortController();
    const draw = (f: VideoFrame) => {
      drawn.current++;
      for (const c of [el, ...views.current]) {
        if (c.width !== f.displayWidth || c.height !== f.displayHeight) [c.width, c.height] = [f.displayWidth, f.displayHeight];
        c.getContext('2d', { alpha: false })!.drawImage(c === el ? f : el, 0, 0); // to the graphics card once: a 4K frame is slow to send
      }
      f.close();
      if (!shown) {
        shown = true;
        setState((s) => ({ ...s, on: true, size: { width: el.width, height: el.height }, error: null }));
      }
    };
    /** The newest frame whose time has come; older ones are skipped. */
    show.current = () => {
      const now = performance.now();
      const n = queue.filter((q) => q.due <= now).length;
      queue.slice(0, Math.max(0, n - 1)).forEach((q) => q.frame.close());
      if (n) draw(queue[n - 1]!.frame);
      queue = queue.slice(n);
    };
    const onFrame = ({ frame: data, at, of, gap, ms }: Finished) => {
      if (!alive) return;
      const frame = new VideoFrame(data, {
        format: 'NV12', codedWidth: out.width, codedHeight: out.height, timestamp: 0, transfer: [data.buffer], // not copied
        colorSpace: { matrix, primaries: 'bt709', transfer: 'iec61966-2-1', fullRange: false },
      } as VideoFrameBufferInit);
      const now = performance.now();
      if (at === 1) base = now;
      // Spread over the time they stand for (`gap` 60ths of a second).
      const due = base + ((at - 1) / of) * gap * (1000 / 60);
      queue.push({ frame, due });
      // This window isn't painting: let go of the oldest.
      if (queue.length > 6) queue.shift()!.frame.close();
      if (now - told > 1000) setState((s) => ((told = now), { ...s, ms }));
    };
    const fail = (e: unknown) => {
      if (!alive) return;
      alive = false;
      from.stop();
      api.stop();
      setState({ ...OFF, error: e instanceof Error ? e.message : String(e) });
    };
    const onPort = (e: MessageEvent) => {
      if (e.source !== window || e.data !== 'profeye-dlss-port' || !e.ports[0]) return;
      port.current?.close();
      port.current = e.ports[0];
      gotPort();
      fetching.abort();
      const { signal } = (fetching = new AbortController());
      port.current.onmessage = async (m: MessageEvent<{ error?: string; url?: string }>) => {
        if (m.data.error) return fail(new Error(m.data.error));
        try {
          await readFinished((await fetch(m.data.url!, { signal })).body!, onFrame);
        } catch (x) {
          if (!signal.aborted) setTimeout(fail, 1000, x); // the helper's own reason, when it has stopped, comes first
        }
      };
    };
    window.addEventListener('message', onPort);
    const loop = () => (show.current(), (raf = requestAnimationFrame(loop)));
    loop();

    void (async () => {
      let started = '';
      for (;;) {
        const frame = await from.next();
        if (!frame) return;
        try {
          if (!alive) return;
          const w = frame.visibleRect!.width & ~1;
          const h = frame.visibleRect!.height & ~1;
          const is709 = /709/.test(frame.colorSpace.matrix ?? '') || (!frame.colorSpace.matrix && h >= 720);
          const args = [`in=${w}x${h}`, `matrix=${is709 ? '709' : '601'}`, `range=${frame.colorSpace.fullRange ? 'full' : 'limited'}`];
          if (started !== args.join()) {
            started = args.join();
            out = dlssSize(w, h, height);
            matrix = is709 ? 'bt709' : 'smpte170m';
            port.current?.close();
            port.current = null;
            const ready = new Promise<void>((resolve) => (gotPort = resolve));
            api.start([...args, `out=${out.width}x${out.height}`, ...tuning(latest.current)]);
            await ready; // a paused video sends just this frame
          }
          port.current?.postMessage(await nv12(frame, w, h));
        } finally {
          frame.close();
        }
      }
    })().catch(fail);

    return () => {
      alive = false;
      show.current = () => {};
      cancelAnimationFrame(raf);
      window.removeEventListener('message', onPort);
      fetching.abort();
      from.stop();
      port.current?.close();
      port.current = null;
      api.stop();
      queue.forEach((q) => q.frame.close());
      setState(OFF);
    };
  }, [source, canvas, height]);
  return { ...state, view, drawn };
}
