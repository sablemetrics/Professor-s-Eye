import { useEffect, useState, type RefObject } from 'react';
import { load, save } from '../lib/storage';

const KEY = 'sablemetrics.fps';
/** The FPS counter's switch (Settings), for every video shown. */
export const fpsShown = () => load(KEY) === '1';
export const showFps = (on: boolean) => save(KEY, on ? '1' : null);

const [W, H] = [240, 135]; // every 8th pixel of 1080p

/**
 * Says whether a picture (RGBA) differs from the last one that did. The game's 30 pictures a second come twice each in the
 * card's 60, and DLSS gives nothing for a repeat: counting repeats would make DLSS look slower. The same test as
 * `changeOf` in native/dlss/main.cpp. Exported for tests.
 */
export function pictureChanges() {
  let last: Uint8ClampedArray | null = null;
  let usual = 0;
  let skipped = false;
  return (px: Uint8ClampedArray) => {
    let moved = last ? 0 : Infinity;
    if (last) for (let i = 1; i < px.length; i += 4) if (Math.abs(px[i]! - last[i]!) > 24) moved++; // green stands in for brightness
    if (moved < 4 || (!skipped && moved < Math.min(px.length / 4 / 500, usual / 6))) {
      skipped = true;
      return false;
    }
    skipped = false;
    usual = last ? moved : 0;
    last = px;
    return true;
  };
}

/** Over a video, top centre (the game keeps it clear): the different pictures shown in the last second. `drawn`: DLSS's own count, while its picture shows. */
export function Fps({ video, drawn }: { video: RefObject<HTMLVideoElement | null>; drawn: RefObject<number> | null }) {
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const count = drawn ?? { current: 0 };
    let id = 0;
    if (!drawn) {
      const x = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: false })!; // on the graphics card: 0.5 ms a look, not 4
      x.imageSmoothingEnabled = false;
      const changed = pictureChanges();
      const look = () => {
        x.drawImage(v, 0, 0, W, H);
        if (changed(x.getImageData(0, 0, W, H).data)) count.current++;
        id = v.requestVideoFrameCallback(look);
      };
      id = v.requestVideoFrameCallback(look);
    }
    let [from, since] = [count.current, performance.now()];
    const t = setInterval(() => {
      const now = performance.now();
      setFps(Math.round(((count.current - from) * 1000) / (now - since)));
      [from, since] = [count.current, now];
    }, 1000);
    return () => {
      clearInterval(t);
      v.cancelVideoFrameCallback(id);
    };
  }, [video, drawn]);
  // Inline styles: the pop-out windows have none of the app's CSS.
  return (
    <div style={{ position: 'absolute', top: 8, left: '50%', transform: 'translateX(-50%)', padding: '2px 8px', borderRadius: 6, background: 'rgba(0,0,0,.65)', color: '#fff', font: '600 14px system-ui, sans-serif', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
      {fps ?? '–'} FPS
    </div>
  );
}
