/**
 * Streamer Mode: tell, frame by frame, whether the Switch screen shows something that gives the player's
 * plans away (team preview, the command / move / target screens, choosing a Pokémon), from a 32×18
 * thumbnail compared with fingerprints learned from recorded matches (`sim tutor signatures`, see
 * sim/tutor/streamer.py): nearer a screen to hide (by `bias`) → hide; unlike anything seen (beyond
 * `novel`) → hide too. `Cover` hides at once and reveals only after the screen has looked safe for a
 * while, so a menu sliding in or a missed frame can't flash through.
 */

export interface Signatures {
  w: number;
  h: number;
  bias: number;
  novel: number;
  /** base64 of n × (w·h·3) bytes (RGB), the fingerprints of screens to hide / to show. */
  hide: string;
  show: string;
}

export interface Fingerprints {
  w: number;
  h: number;
  bias: number;
  novel: number;
  hide: Uint8Array[];
  show: Uint8Array[];
}

export function decode(sig: Signatures): Fingerprints {
  const size = sig.w * sig.h * 3;
  const split = (b64: string) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return Array.from({ length: bytes.length / size }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
  };
  return { w: sig.w, h: sig.h, bias: sig.bias, novel: sig.novel, hide: split(sig.hide), show: split(sig.show) };
}

/** Mean absolute difference (0–1) between an RGBA thumbnail and the nearest RGB fingerprint. */
function nearest(rgba: ArrayLike<number>, protos: Uint8Array[]): number {
  let best = Infinity;
  for (const p of protos) {
    let sum = 0;
    for (let i = 0, j = 0; j < p.length; i += 4, j += 3) {
      sum += Math.abs(rgba[i]! - p[j]!) + Math.abs(rgba[i + 1]! - p[j + 1]!) + Math.abs(rgba[i + 2]! - p[j + 2]!);
      if (sum >= best * p.length * 255) break; // already further than the best so far
    }
    best = Math.min(best, sum / (p.length * 255));
  }
  return best;
}

/** Whether this thumbnail (RGBA, w×h, as a canvas gives it) should be hidden. */
export function shouldHide(rgba: ArrayLike<number>, fp: Fingerprints): boolean {
  const toHide = nearest(rgba, fp.hide);
  const toShow = nearest(rgba, fp.show);
  return toHide < toShow * fp.bias || Math.min(toHide, toShow) > fp.novel;
}

/** Hide at once; show again only after `revealMs` of frames that look safe. Starts hidden. */
export class Cover {
  private safeSince: number | null = null;
  hidden = true;
  constructor(private revealMs = 800) {}

  /** Feed one frame's verdict at time `now` (ms); returns whether to cover the screen. */
  update(hide: boolean, now: number): boolean {
    if (hide) {
      this.safeSince = null;
      this.hidden = true;
    } else {
      this.safeSince ??= now;
      if (now - this.safeSince >= this.revealMs) this.hidden = false;
    }
    return this.hidden;
  }
}
