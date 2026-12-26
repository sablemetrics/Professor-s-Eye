import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_RECORDING_QUALITY, RECORDING_QUALITIES, mbPerMinute, recordingQuality } from '@sablemetrics/shared';
import type { TutorGameLog, TutorRecording, TutorReviewJob, TutorSpeedClue, TutorUpload, TutorWatchState } from '@sablemetrics/shared';
import type { Signatures } from '../lib/streamer';
import { ApiError, getJson, invalidateApi, sendJson, useApi } from '../lib/api';
import type { MyTeam } from './MyTeam';
import { dateTime } from '../lib/fmt';
import { useFormat } from '../lib/format';
import { narrate } from '../lib/turnLog';
import { Card, Empty } from './ui';
import { OpponentTeam } from './OpponentTeam';
import { TurnNotes } from './TurnNotes';
import { ClipMaker } from './ClipMaker';
import { CategoryName, CategoryPicker, EVERY, type CategorizedRecording, type RecorderStatus, type RecordingCategories } from './Categories';
import { DlssStatus, ExportVideo } from './Dlss';
import { Fps, fpsShown } from './Fps';
import { savedDlss, usableDlss, useDlss, useDlssInfo } from '../lib/dlss';
import { linkTarget } from '../lib/notes';
import { href, useRoute } from '../lib/router';
import { load, save } from '../lib/storage';
import { addToTally } from '../lib/tally';

/**
 * The Switch screen (Match Recorder: records only, no advice) and your recorded matches (Match Viewer).
 */

export const INPUT = 'w-full rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-sm';
export const PRIMARY =
  'rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-strong disabled:opacity-50';
export const SUBTLE = 'rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2 hover:bg-surface disabled:opacity-50';
export const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB`;

/** Poll `url` every `ms` while `on`; the latest response (or error). */
export function usePoll<T>(url: string, ms: number, on = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const poll = () =>
      getJson<T>(url)
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e: Error) => alive && setError(e.message));
    poll();
    const t = setInterval(poll, ms);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [url, ms, on, tick]);
  return { data, error, refresh: () => setTick((t) => t + 1) };
}

const DEVICE_KEY = 'sablemetrics.tutor.device';
const FRAME_MS = 500; // frames sent to the match detector: 2 a second

const VOLUME_KEY = 'sablemetrics.tutor.volume';
/** The Switch screen's volume, 0–1 (remembered; full when never set). */
const savedVolume = () => {
  const v = Number(load(VOLUME_KEY) ?? 1);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
};

const STREAMER_KEY = 'sablemetrics.streamerMode';
const savedStreamer = () => {
  try {
    return localStorage.getItem(STREAMER_KEY) === '1';
  } catch {
    return false;
  }
};

/** The saved capture device id (a per-browser convenience). */
const savedDevice = () => {
  try {
    return localStorage.getItem(DEVICE_KEY) ?? '';
  } catch {
    return '';
  }
};

/**
 * The cameras to try, best first: the one picked in the menu, then a capture card by name, then any
 * camera that isn't a laptop / phone / virtual one (OBS Virtual Camera and the like show OBS, not the
 * Switch), then the rest. Trying them in turn means a remembered device that won't open (a virtual
 * camera with nothing behind it) can't leave the screen stuck off.
 */
export function cameraOrder<T extends { deviceId: string; label: string }>(cams: T[], wanted: string): T[] {
  const order = [
    cams.find((d) => d.deviceId === wanted),
    cams.find((d) => /hagibis|capture|usb video|cam link|elgato/i.test(d.label)),
    cams.find((d) => !/facetime|built-in|iphone|virtual/i.test(d.label)),
    ...cams,
  ];
  return [...new Set(order.filter((d): d is T => !!d))];
}

/**
 * The Switch screen: the capture card as a camera in the browser (video + the card's audio, with the
 * voice processing off so game sound stays clean), full screen. While Auto-record's detector reads
 * the screen, a frame goes to it every FRAME_MS (skipped while the last is still uploading). Needs
 * a secure page (localhost on the computer the card is plugged into).
 */
/** A second window the page draws into: it (null while closed) and what opens it. It closes with this page. */
function usePopup(name: string, title: string, onBlocked: () => void) {
  const [popup, setPopup] = useState<Window | null>(null);
  const open = () => {
    const w = window.open('', name, 'popup,width=1280,height=720');
    if (!w) return onBlocked();
    w.document.title = title;
    w.document.body.replaceChildren();
    w.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
    setPopup(w);
  };
  useEffect(() => {
    if (!popup) return;
    const t = setInterval(() => popup.closed && setPopup(null), 500); // closed by the user
    const close = () => popup.close();
    window.addEventListener('pagehide', close); // Sablemetrics closed or reloaded: take it along
    return () => {
      clearInterval(t);
      window.removeEventListener('pagehide', close);
      close(); // the Switch screen left the page
    };
  }, [popup]);
  return [popup, open] as const;
}

export function SwitchScreen({
  on,
  onChange,
  watching,
  onWatch,
  recording,
  onRecorded,
  quality = DEFAULT_RECORDING_QUALITY,
  categories,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  /** The Auto Match Recorder's detector is on (it reads this screen). */
  watching: boolean;
  onWatch: (on: boolean) => void;
  /** The recording being made (server side), if any. */
  recording: TutorUpload | null;
  onRecorded: () => void;
  /** The Recording quality setting (TutorStatus.quality); the slider under the screen changes it. */
  quality?: number;
  /** Your recording categories; the menu under the screen picks where new recordings go. */
  categories?: RecordingCategories;
}) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [wanted, setWanted] = useState(savedDevice); // picked in the menu (or remembered)
  const [device, setDevice] = useState(''); // the one open
  const [volume, setVolumeState] = useState(savedVolume);
  const [muted, setMuted] = useState(volume === 0);
  const setVolume = (v: number) => {
    setVolumeState(v);
    setMuted(v === 0);
    save(VOLUME_KEY, String(v));
  };
  // Streamer Mode: cover the picture whenever the game shows the player's plans.
  // Only what's on screen: recordings and the frames the detector reads come from the stream itself.
  const [streamer, setStreamerState] = useState(savedStreamer);
  const [covered, setCovered] = useState(true);
  const setStreamer = (v: boolean) => {
    setStreamerState(v);
    try {
      localStorage.setItem(STREAMER_KEY, v ? '1' : '0');
    } catch {
      /* not remembered this time */
    }
  };
  const [error, setError] = useState<string | null>(null);
  const supported = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  // Open (or switch) the capture device while the screen is on.
  useEffect(() => {
    if (!on || !supported) return;
    let cancelled = false;
    let opened: MediaStream | null = null;
    (async () => {
      try {
        // Device labels are only listed once camera access is granted.
        let all = await navigator.mediaDevices.enumerateDevices();
        if (!all.some((d) => d.kind === 'videoinput' && d.label)) {
          (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop());
          all = await navigator.mediaDevices.enumerateDevices();
        }
        const cams = all.filter((d) => d.kind === 'videoinput');
        if (!cancelled) setDevices(cams); // the menu stays usable even if none of them opens
        const order = cameraOrder(cams, wanted);
        if (!order.length) throw new Error('No capture card found: is it plugged in?');
        let cam: MediaDeviceInfo | undefined;
        let failed: string | null = null;
        for (const c of order) {
          const mic = all.find((d) => d.kind === 'audioinput' && (d.groupId === c.groupId || d.label === c.label));
          try {
            opened = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: c.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
              audio: mic
                ? { deviceId: { exact: mic.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
                : false,
            });
            cam = c;
            break;
          } catch (e) {
            failed ??= `Couldn't open ${c.label || 'that camera'} (${e instanceof Error ? e.message : String(e)})`;
            if (c === order[order.length - 1]) throw new Error(failed, { cause: e });
          }
        }
        if (cancelled || !opened || !cam) return opened?.getTracks().forEach((t) => t.stop());
        setDevice(cam.deviceId);
        try {
          localStorage.setItem(DEVICE_KEY, cam.deviceId);
        } catch {
          /* storage unavailable: pick it again next time */
        }
        setStream(opened);
        setError(failed && `${failed}: showing ${cam.label || 'another camera'} instead.`);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
          onChange(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      opened?.getTracks().forEach((t) => t.stop());
      setStream(null);
    };
  }, [on, wanted, supported]);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);
  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [volume, stream]);

  // Frames for the match detector.
  useEffect(() => {
    if (!watching || !stream) return;
    const canvas = document.createElement('canvas');
    let busy = false;
    const t = setInterval(() => {
      const v = video.current;
      if (busy || !v || !v.videoWidth) return;
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      canvas.getContext('2d')?.drawImage(v, 0, 0);
      busy = true;
      canvas.toBlob(
        (blob) => {
          if (!blob) return void (busy = false);
          fetch('/api/tutor/frame', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob })
            .catch(() => {})
            .finally(() => (busy = false));
        },
        'image/jpeg',
        0.85,
      );
    }, FRAME_MS);
    return () => clearInterval(t);
  }, [watching, stream]);

  // Full screen (the box: game + this bar); Exit is in the bar too, not only Esc.
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());

  // Stream window: a second window with the same picture under Streamer Mode's covers, always muted
  // (the sound stays here), for streaming software to capture (OBS: Window Capture). This window then
  // shows the full picture, so you play from it as usual.
  const blocked = () => setError('The window was blocked: allow pop-ups for Sablemetrics and try again.');
  const [popup, openPopup] = usePopup('sablemetrics-stream', 'Sablemetrics · Stream', blocked);
  // Pop-out: the picture as it is here (covered only when it's covered here), in a window of its own to play from.
  const [popout, openPopout] = usePopup('sablemetrics-switch', 'Switch screen', blocked);

  // Recording: the browser records the stream (MediaRecorder) and uploads it in 2 s chunks, in order;
  // the server compresses it to HEVC when it stops (both bitrates from the Recording quality setting).
  const recorder = useRef<MediaRecorder | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const record = async (auto = false) => {
    if (!stream || recorder.current) return;
    setRecError(null);
    const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(
      (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t),
    );
    if (!mime) return setRecError('This browser can’t record video.');
    const type = mime.startsWith('video/mp4') ? 'video/mp4' : 'video/webm';
    try {
      const { recording: rec, videoBitsPerSecond = 5_000_000 } = await sendJson<{ recording: TutorUpload; videoBitsPerSecond?: number }>(
        'POST',
        '/api/tutor/recording',
        { on: true, type, ...(auto && { auto: true }) },
      );
      const r = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond });
      let chain = Promise.resolve();
      r.ondataavailable = (e) => {
        if (!e.data.size) return;
        chain = chain.then(() =>
          fetch(`/api/tutor/recording/chunk?file=${encodeURIComponent(rec.file)}`, {
            method: 'POST',
            headers: { 'Content-Type': type },
            body: e.data,
          }).then(
            () => {},
            () => setRecError('A part of the recording didn’t upload.'),
          ),
        );
      };
      r.onstop = () =>
        void chain.then(() => sendJson('POST', '/api/tutor/recording', { on: false, file: rec.file })).finally(onRecorded);
      r.start(2000);
      recorder.current = r;
    } catch (e) {
      setRecError(e instanceof ApiError ? e.message : String(e));
    }
    onRecorded();
  };
  // An auto-recorded match counts once, when its recording stops: the WON / LOST screen can still correct the result before.
  const countMatch = () => {
    const a = auto.current;
    const o = a.on && recorder.current ? outcome(a.result) : null;
    a.on = false;
    a.result = null;
    if (o) addToTally(o);
  };
  const stopRecording = () => {
    countMatch();
    if (recorder.current) {
      recorder.current.stop();
      recorder.current = null;
    } else void sendJson('POST', '/api/tutor/recording', { on: false }).finally(onRecorded); // left over from a reload
  };
  useEffect(() => {
    if (!stream && recorder.current) stopRecording(); // the screen was turned off
  }, [stream]);
  useEffect(
    () => () => {
      countMatch();
      recorder.current?.stop();
    },
    [],
  );
  const recordingHere = !!recorder.current || !!recording;

  // DLSS: a canvas over the video (and the stream window's picture). Only what's shown: the recorder, the detector's frames
  // and Streamer Mode's check all use the capture card's own stream.
  const canvas = useRef<HTMLCanvasElement>(null);
  const dlssInfo = useDlssInfo();
  const [dlssSettings] = useState(savedDlss);
  const [fps] = useState(fpsShown);
  const dlssLive = !!dlssInfo?.live && dlssInfo.available && dlssSettings.on;
  const dlss = useDlss(dlssLive ? stream : null, canvas, dlssInfo ? usableDlss(dlssInfo, dlssSettings) : dlssSettings);

  // Streamer Mode: every video frame → 32×18 thumbnail → hide / show (lib/streamer), covering at once.
  const filtering = streamer || !!popup; // the stream window always has the covers
  useEffect(() => {
    if (!filtering || !stream) return;
    setCovered(true);
    let alive = true;
    let handle = 0;
    const v = video.current;
    const canvas = document.createElement('canvas');
    void Promise.all([import('../lib/streamer'), import('../lib/streamerSignatures.json')]).then(([lib, sig]) => {
      if (!alive || !v) return;
      const fp = lib.decode(sig.default as unknown as Signatures);
      canvas.width = fp.w;
      canvas.height = fp.h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = 'high';
      const cover = new lib.Cover();
      let last = true;
      const check = () => {
        if (!alive) return;
        if (v.videoWidth) {
          ctx.drawImage(v, 0, 0, fp.w, fp.h);
          const hide = cover.update(lib.shouldHide(ctx.getImageData(0, 0, fp.w, fp.h).data, fp), performance.now());
          if (hide !== last) setCovered((last = hide));
        }
        handle = 'requestVideoFrameCallback' in v ? v.requestVideoFrameCallback(check) : requestAnimationFrame(check);
      };
      check();
    });
    return () => {
      alive = false;
      if (v && 'cancelVideoFrameCallback' in v) v.cancelVideoFrameCallback(handle);
      cancelAnimationFrame(handle);
    };
  }, [filtering, stream]);
  // With a stream window the covers go there; this window is yours to play from.
  const hideNow = streamer && covered && !popup;

  // Auto Match Recorder: start at team preview / the first turn, stop a few seconds after the result.
  // A match you stop by hand isn't restarted until the next one.
  const [phase, setPhase] = useState<TutorWatchState['phase'] | null>(null);
  const [boxTeam, setBoxTeam] = useState<TutorWatchState['box'] | null>(null);
  // The server saves the team read (the Box or a team summary) in the shared Teams/ folder under its name, updating
  // the team of that name. The Teams tab reads them again on each change; "Team Registered" shows once per team.
  const registeredName = boxTeam?.saved?.team ?? null;
  useEffect(() => {
    if (registeredName) invalidateApi('/api/my-teams');
  }, [registeredName, boxTeam?.paste]);
  const [registered, setRegistered] = useState<{ name: string; updated: boolean } | null>(null);
  useEffect(() => {
    if (!registeredName || announced.has(registeredName)) return;
    announced.add(registeredName);
    // New (its file made during this read) or one already saved under that name, updated.
    const since = Date.now() - 15_000;
    getJson<MyTeam[]>('/api/my-teams').then(
      (teams) => {
        const made = teams.find((x) => x.name === registeredName)?.createdAt;
        setRegistered({ name: registeredName, updated: !!made && Date.parse(made) < since });
      },
      () => setRegistered({ name: registeredName, updated: false }),
    );
  }, [registeredName]);
  useEffect(() => {
    if (!registered) return;
    const t = setTimeout(() => setRegistered(null), 5000);
    return () => clearTimeout(t);
  }, [registered]);
  const auto = useRef({ on: false, starting: false, skip: false, result: null as string | null });
  useEffect(() => {
    if (!watching || !stream) return setPhase(null);
    let alive = true;
    const tick = async () => {
      const st = await getJson<TutorWatchState>('/api/tutor/watch/state').catch(() => null);
      if (!alive || !st) return;
      setPhase(st.phase);
      setBoxTeam(st.box ?? null);
      const a = auto.current;
      if (st.phase === 'idle' || st.phase === 'ended') a.skip = false;
      if (a.on && st.result) a.result = st.result;
      if ((st.phase === 'preview' || st.phase === 'battle') && !recorder.current && !a.starting && !a.skip) {
        a.starting = true;
        a.on = true;
        a.result = null;
        await record(true);
        a.starting = false;
      }
      // Stop once the match's end screens have passed (the fade to black after WON / LOST, or the
      // rewards screen); 45 s after the result if they weren't recognised.
      if (st.phase === 'ended' && recorder.current && a.on && (st.done || (st.ended_t && Date.now() / 1000 - st.ended_t > 45)))
        stopRecording();
    };
    const t = setInterval(() => void tick(), 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [watching, stream]);
  const stopByHand = () => {
    if (watching && phase !== 'ended') auto.current.skip = true;
    stopRecording();
  };

  return (
    <Card
      title="Switch screen"
      subtitle="Play from here: the capture card’s picture and sound."
      action={
        <button type="button" className={on ? SUBTLE : PRIMARY} disabled={!supported} onClick={() => onChange(!on)}>
          {on ? 'Turn off' : 'Show the Switch'}
        </button>
      }
    >
      <div
        ref={box}
        className="grid gap-3 bg-surface [&:fullscreen]:h-screen [&:fullscreen]:grid-rows-[auto_minmax(0,1fr)] [&:fullscreen]:p-3"
      >
        {registered && <TeamRegistered name={registered.name} updated={registered.updated} onClose={() => setRegistered(null)} />}
        <div className="flex flex-wrap items-center gap-2">
          {on && (
            <button type="button" className={recordingHere ? PRIMARY : SUBTLE} onClick={recordingHere ? stopByHand : () => void record()}>
              {recordingHere ? (
                <>
                  <span className="text-gem">●</span> Stop recording{recording ? ` (${mb(recording.bytes)})` : ''}
                </>
              ) : (
                'Record'
              )}
            </button>
          )}
          <label
            className="flex items-center gap-2 text-xs text-ink-2"
            title="Starts recording when a match starts and stops after it ends. Records only: no advice. While it's on, opening a team in your Box imports it (scroll through the six to read every build), and so does a team's summary in Battle Teams or Share Your Battle Teams."
          >
            <input type="checkbox" checked={watching} disabled={!on && !watching} onChange={(e) => onWatch(e.target.checked)} />
            Auto-record matches
          </label>
          {watching && on && boxTeam && <BoxImport box={boxTeam} />}
          {watching && on && (
            <span className="text-xs text-ink-3">
              {phase === 'preview' || phase === 'battle'
                ? 'Match in progress'
                : phase === 'ended'
                  ? 'Match over'
                  : 'Waiting for a match…'}
            </span>
          )}
          <label
            className="flex items-center gap-2 text-xs text-ink-2"
            title="Covers the picture whenever team preview, the move / target screens or choosing a Pokémon is showing, so viewers can't see your plans. Only on screen: recordings keep the full picture."
          >
            <input type="checkbox" checked={streamer} onChange={(e) => setStreamer(e.target.checked)} />
            Streamer Mode
          </label>
          {(on || popup) && (
            <button
              type="button"
              className={popup ? PRIMARY : SUBTLE}
              title="Opens a second window with the same picture and Streamer Mode’s covers, without sound, to capture in OBS (Window Capture). This window then shows everything, so you play from it."
              onClick={() => (popup ? popup.close() : openPopup())}
            >
              {popup ? 'Close stream window' : 'Stream window'}
            </button>
          )}
          {(on || popout) && (
            <button
              type="button"
              className={popout ? PRIMARY : SUBTLE}
              title="Opens the picture in a window of its own that you can resize and move to another screen. Double-click it for full screen. The sound keeps playing from this window."
              onClick={() => (popout ? popout.close() : openPopout())}
            >
              {popout ? 'Close pop-out' : 'Pop out'}
            </button>
          )}
          {on && error && <span className="text-xs text-ink-3">{error}</span>}
          <span className="flex-1" />
          {devices.length > 1 && (
            <select className={`${INPUT} w-auto`} value={on && device ? device : wanted} onChange={(e) => setWanted(e.target.value)} aria-label="Capture device">
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Camera'}
                </option>
              ))}
            </select>
          )}
          {on && (
            <span className="flex items-center gap-2">
              <button type="button" className={SUBTLE} onClick={() => (muted && volume === 0 ? setVolume(1) : setMuted(!muted))}>
                {muted ? 'Unmute' : 'Mute'}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`}
                className="w-24"
                onChange={(e) => setVolume(Number(e.target.value))}
              />
            </span>
          )}
          {(on || full) && (
            <button type="button" className={SUBTLE} onClick={fullscreen}>
              {full ? 'Exit full screen' : 'Full screen'}
            </button>
          )}
        </div>
        <div className="relative flex min-h-0 items-center justify-center overflow-hidden rounded-lg bg-black">
          {on ? (
            <>
              <video ref={video} autoPlay playsInline muted={muted} className="aspect-video max-h-full w-full object-contain" />
              {/* Above the video, under Streamer Mode's cover, which stays 0.8 s after the plans are gone: longer than DLSS lags. */}
              <canvas ref={canvas} aria-hidden="true" className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${dlss.on ? '' : 'hidden'}`} />
              {fps && <Fps video={video} drawn={dlss.on ? dlss.drawn : null} />}
              {hideNow && (
                <div className="absolute inset-0 flex items-center justify-center bg-black text-sm font-medium text-white/60" role="status">
                  Streamer Mode
                </div>
              )}
            </>
          ) : (
            <p className="aspect-video w-full content-center p-6 text-center text-sm text-white/70">
              {!supported
                ? 'Open Sablemetrics on the Mac the capture card is plugged into (http://localhost) to see the Switch here.'
                : (error ?? 'The Switch screen is off.')}
            </p>
          )}
        </div>
      </div>
      <RecordingQuality
        value={quality}
        onSave={(q) => void sendJson('PUT', '/api/tutor/quality', { quality: q }).catch(() => {}).finally(onRecorded)}
      />
      {categories && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="font-medium">Save new recordings in</span>
          <CategoryPicker
            label="Category for new recordings"
            names={categories.names}
            value={categories.current}
            onPick={(name) =>
              void sendJson('PUT', '/api/tutor/category', { name })
                .then(() => setRecError(null), (e: Error) => setRecError(e.message))
                .finally(onRecorded)
            }
          />
          {recordingHere && <span className="text-xs text-ink-3">From the next recording on.</span>}
        </div>
      )}
      {/* Leaving this page ends a recording: no link away during one. */}
      {dlssInfo?.live && <DlssStatus info={dlssInfo} on={dlssSettings.on} state={on ? dlss : null} link={!recordingHere} />}
      {popup &&
        createPortal(<StreamView stream={stream} covered={covered} deviceId={device} win={popup} dlss={dlss} fps={fps} />, popup.document.body)}
      {popout && createPortal(<StreamView stream={stream} covered={hideNow} deviceId={device} win={popout} dlss={dlss} fps={fps} />, popout.document.body)}
      {popup && (
        <p className="mt-2 text-xs text-ink-3">
          Stream window open: capture it in OBS (Window Capture, “Sablemetrics · Stream”). It has Streamer Mode’s covers and no
          sound; this window shows everything and plays the sound.
        </p>
      )}
      {recError && <p className="mt-2 text-xs text-ink-2">{recError}</p>}
    </Card>
  );
}

/**
 * The content of the stream window and the pop-out (rendered into them): the capture card's picture, muted, under
 * Streamer Mode's cover; double-click for full screen. It plays the main window's stream; if that browser won't play a stream from
 * another window, it opens the card's video itself (video only, so there's still one sound output).
 * Inline styles: the pop-up has none of the app's CSS. Exported for tests.
 */
export function StreamView({ stream, covered, deviceId, win, dlss, fps }: { stream: MediaStream | null; covered: boolean; deviceId: string; win: Window; dlss: Pick<ReturnType<typeof useDlss>, 'on' | 'view' | 'drawn'>; fps: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    void v.play().catch(() => {});
    let own: MediaStream | null = null;
    const t = setTimeout(async () => {
      if (v.videoWidth || !deviceId || !win.navigator.mediaDevices) return;
      try {
        own = await win.navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        v.srcObject = own;
        void v.play().catch(() => {});
      } catch {
        /* the cover still shows: nothing leaks */
      }
    }, 2000);
    return () => {
      clearTimeout(t);
      own?.getTracks().forEach((x) => x.stop());
    };
  }, [stream, deviceId, win]);
  const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;
  return (
    <div
      style={{ position: 'fixed', inset: 0, background: '#000' }}
      onDoubleClick={() => void (win.document.fullscreenElement ? win.document.exitFullscreen() : win.document.documentElement.requestFullscreen())}
    >
      <video ref={ref} autoPlay playsInline muted style={{ ...fill, objectFit: 'contain' }} />
      {dlss.on && <canvas ref={dlss.view} style={{ ...fill, objectFit: 'contain' }} />}
      {fps && <Fps video={ref} drawn={dlss.on ? dlss.drawn : null} />}
      {(covered || !stream) && (
        <div
          role="status"
          style={{ ...fill, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#000', color: 'rgba(255,255,255,.6)', font: '600 24px system-ui, sans-serif' }}
        >
          {stream ? 'Streamer Mode' : 'The Switch screen is off'}
        </div>
      )}
    </div>
  );
}

/**
 * The team read from Pokémon Champions' Box screen or a team summary (Battle Teams, Share Your Battle Teams: no stat
 * points there, so no slot has `sp`), and where it's saved (exported for tests).
 */
export function BoxImport({ box }: { box: NonNullable<TutorWatchState['box']> }) {
  const savedTo = box.saved?.team;
  const n = box.slots.length;
  const summary = box.slots.every((s) => !s.sp);
  const known = box.slots.filter((s) => s.species).length;
  return (
    <span className="text-xs text-ink-2" title={box.paste}>
      {summary ? (
        <>
          Team <b className="text-ink">{box.team ?? '?'}</b>: {known} of {n} Pokémon read
        </>
      ) : (
        <>
          Box team <b className="text-ink">{box.team ?? '?'}</b>: {box.complete} of {n} build{n === 1 ? '' : 's'} read
          {box.complete < n ? ' (scroll through the rest)' : ''}
        </>
      )}
      {savedTo ? (
        <>
          {' · saved in '}
          <a className="text-accent hover:underline" href={href('/tools/teams')}>
            Teams
          </a>
          {` as “${savedTo}”`}
        </>
      ) : box.saved ? (
        ` · saved (${box.saved.file})`
      ) : (
        ''
      )}
    </span>
  );
}

/** "Team Registered": a team read from the game was saved in Teams (shown for a few seconds; exported for tests). */
// ponytail: the teams already announced this session, outside the screen so coming back to Match Recorder (the reader
// still holding the last team) doesn't announce it again.
const announced = new Set<string>();

/** The notice when Auto-record saves a team: Team Registered (a new one) or Team Updated (one already saved by that name). */
export function TeamRegistered({ name, updated = false, onClose }: { name: string; updated?: boolean; onClose: () => void }) {
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-50 flex max-w-xs items-start gap-3 rounded-xl border border-line bg-surface p-3 text-sm shadow-lg">
      <div>
        <p className="font-semibold">{updated ? 'Team Updated' : 'Team Registered'}</p>
        <p className="text-ink-2">
          “{name}” is {updated ? 'updated' : 'saved'} in{' '}
          <a className="text-accent hover:underline" href={href('/tools/teams')}>
            Teams
          </a>
          .
        </p>
      </div>
      <button type="button" className="text-ink-3 hover:text-ink" aria-label="Close" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

/**
 * The Recording quality slider under the Switch screen (Match Recorder), Best quality … Most compressed
 * (saved on the server; new recordings and Compress use it). Exported for tests.
 */
export function RecordingQuality({ value, onSave }: { value: number; onSave: (q: number) => void }) {
  const [q, setQ] = useState(value);
  useEffect(() => setQ(value), [value]);
  const step = recordingQuality(q);
  const last = RECORDING_QUALITIES.length - 1;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <label htmlFor="recording-quality" className="font-medium">
        Recording quality
      </label>
      <span className="text-xs text-ink-3">{RECORDING_QUALITIES[0].label}</span>
      <input
        id="recording-quality"
        type="range"
        min={0}
        max={last}
        step={1}
        value={q}
        aria-valuetext={step.label}
        className="w-40 max-w-full"
        onChange={(e) => setQ(Number(e.target.value))}
        onPointerUp={() => q !== value && onSave(q)}
        onKeyUp={() => q !== value && onSave(q)}
        onBlur={() => q !== value && onSave(q)}
      />
      <span className="text-xs text-ink-3">{recordingQuality(last).label}</span>
      <span className="text-xs text-ink-2">
        <b className="text-ink">{step.label}</b>
        {q === DEFAULT_RECORDING_QUALITY && ' (default)'}: ~{step.kbps >= 1000 ? `${step.kbps / 1000} Mbit/s` : `${step.kbps} kbit/s`}, about{' '}
        {mbPerMinute(step.kbps)} MB a minute
        {q > DEFAULT_RECORDING_QUALITY && '. Small text may blur, which can make the turn log less accurate'}
      </span>
    </div>
  );
}

/** Turn the Auto Match Recorder's detector on / off. */
export const setWatching = (on: boolean, done: () => void) =>
  void sendJson('POST', '/api/tutor/watch', { on }).catch(() => {}).finally(done);

/** Your recordings: watch, review, favorite, delete (exported for tests). */
const CHUNK = 16 * 1024 * 1024;

const WHEN = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
/** A recording's heading: when it started (from its "2026-11-04 21-39-25…" name, else the file's
 * time) and who it was against; footage with no battle seen (the Box, team building) is just
 * "Recording". */
export function recordingTitle(r: Pick<TutorRecording, 'file' | 'modifiedAt' | 'opponent' | 'hasLog'>): string {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)/.exec(r.file);
  const d = m ? new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : new Date(r.modifiedAt);
  return `${WHEN.format(d)} · ${r.opponent ? `vs ${r.opponent}` : r.hasLog ? 'Battle' : 'Recording'}`;
}

/** Your record against one opponent across your recordings, by trainer name (case ignored). Exported for tests. */
export function opponentGames(recs: Pick<TutorRecording, 'opponent' | 'result'>[], opponent: string) {
  const key = opponent.trim().toLowerCase();
  const games = recs.filter((r) => r.opponent?.trim().toLowerCase() === key);
  return { games: games.length, ...recordOf(games) };
}

/** Won / Lost / Draw from a turn log's result (anything else isn't a finished game). */
export function outcome(result: string | null | undefined): 'won' | 'lost' | 'draw' | null {
  const r = (result ?? '').toLowerCase();
  return r === 'won' ? 'won' : r === 'lost' ? 'lost' : r === 'draw' || r === 'tie' ? 'draw' : null;
}

/** Your record over the recorded matches (exported for tests). */
export function recordOf(recs: Pick<TutorRecording, 'result'>[]): { won: number; lost: number; draw: number } {
  const n = { won: 0, lost: 0, draw: 0 };
  for (const r of recs) {
    const o = outcome(r.result);
    if (o) n[o]++;
  }
  return n;
}

const RESULT_STYLE = {
  won: 'bg-green/20 text-green ring-green/40',
  lost: 'bg-red/20 text-red ring-red/40',
  draw: 'bg-amber-400/20 text-amber-500 ring-amber-400/40',
} as const;
const RESULT_LABEL = { won: 'Won', lost: 'Lost', draw: 'Draw' } as const;

function ResultBadge({ result }: { result: string | null | undefined }) {
  const o = outcome(result);
  if (!o) return result ? <b className="ml-2 text-xs text-ink-2">{result}</b> : null;
  return <b className={`ml-2 rounded px-1.5 py-0.5 text-xs uppercase tracking-wide ring-1 ${RESULT_STYLE[o]}`}>{RESULT_LABEL[o]}</b>;
}

function RecordBar({ recs }: { recs: TutorRecording[] }) {
  const n = recordOf(recs);
  const games = n.won + n.lost + n.draw;
  if (!games) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Your record in recorded matches">
      <span className="font-medium">Record</span>
      {(['won', 'lost', 'draw'] as const).map((k) => (
        <span key={k} className={`rounded-md px-2 py-0.5 font-semibold tabular-nums ring-1 ${RESULT_STYLE[k]}`}>
          {n[k]} {RESULT_LABEL[k]}
        </span>
      ))}
      <span className="text-xs text-ink-3">
        {Math.round((100 * n.won) / games)}% won over {games} match{games === 1 ? '' : 'es'}
      </span>
    </div>
  );
}

/** Tools › Match Viewer's list of recordings (watch, turn log, manage). */
export function Recordings({ status, onChange }: { status: RecorderStatus | null; onChange: () => void }) {
  const { format } = useFormat();
  const [importing, setImporting] = useState<string | null>(null);
  // A note's link opens its recording at its moment (#/tools/viewer?file=…&t=…).
  const target = linkTarget(useRoute());
  const [open, setOpen] = useState<string | null>(target?.file ?? null);
  /** The recording whose opponent's team is shown (View Opponent's Team). */
  const [foe, setFoe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyFav, setOnlyFav] = useState(false);
  const [q, setQ] = useState('');
  /** The category shown: EVERY, a name, or null for Default. */
  const [picked, setCategory] = useState<string | null>(EVERY);
  const [renaming, setRenaming] = useState(false);
  const categories = status?.categories?.names ?? [];
  const category = picked === null || categories.includes(picked) ? picked : EVERY;
  const named = category === EVERY ? null : category; // a category of your own, which can be renamed or deleted
  const review = status?.review ?? null;
  const reviewing = !!review && !review.finishedAt;
  const all = status?.recordings ?? [];
  // Search: file name, opponent, result and the Pokémon in it (every word must match).
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = (r: TutorRecording) => [r.file, r.opponent ?? '', r.result ?? '', ...(r.pokemon ?? [])].join(' ').toLowerCase();
  const inCategory = category === EVERY ? all : all.filter((r) => (r.category ?? null) === category);
  const shown = inCategory.filter((r) => (!onlyFav || r.favorite) && words.every((w) => haystack(r).includes(w)));
  const compressing = new Set(status?.compressing ?? []);
  const quality = status?.quality ?? DEFAULT_RECORDING_QUALITY;
  const url = (r: { file: string }) => `/api/tutor/recordings/${encodeURIComponent(r.file)}`;
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
    onChange();
  };
  /** Import a video file (an OBS recording, …) in chunks, so it can be watched and analysed. */
  const importFile = async (f: File) => {
    setError(null);
    try {
      const { recording: rec } = await sendJson<{ recording: TutorUpload }>('POST', '/api/tutor/recording', { on: true, name: f.name });
      for (let at = 0; at < f.size; at += CHUNK) {
        setImporting(`Importing ${f.name}: ${Math.round((at / f.size) * 100)}%`);
        const res = await fetch(`/api/tutor/recording/chunk?file=${encodeURIComponent(rec.file)}`, {
          method: 'POST',
          headers: { 'Content-Type': /\.webm$/i.test(rec.file) ? 'video/webm' : 'video/mp4' },
          body: f.slice(at, at + CHUNK),
        });
        if (!res.ok) throw new Error('The import stopped part-way.');
      }
      await sendJson('POST', '/api/tutor/recording', { on: false, file: rec.file });
      if (named) await sendJson('PUT', `${url(rec)}/category`, { category: named }); // imported while looking at it
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    }
    setImporting(null);
    onChange();
  };
  const star = (r: TutorRecording) => act(() => sendJson('PUT', `${url(r)}/favorite`, { favorite: !r.favorite }));
  const remove = (r: TutorRecording) => {
    const warn = r.favorite ? ' It’s one of your favorites.' : '';
    if (!window.confirm(`Delete “${r.file}” and its turn log?${warn} This can’t be undone.`)) return;
    if (open === r.file) setOpen(null);
    void act(() => sendJson('DELETE', url(r)));
  };

  const move = (r: CategorizedRecording, to: string | null) => act(() => sendJson('PUT', `${url(r)}/category`, { category: to }));
  const categoryUrl = (name: string) => `/api/tutor/categories/${encodeURIComponent(name)}`;
  const rename = (from: string, to: string) =>
    act(async () => {
      await sendJson('PATCH', categoryUrl(from), { name: to });
      setCategory(to);
      setRenaming(false);
    });
  const removeCategory = (name: string) => {
    if (!window.confirm(`Delete the category “${name}”? Its recordings are kept and go back to Default.`)) return;
    void act(() => sendJson('DELETE', categoryUrl(name)));
  };

  const start = async (r: TutorRecording) => {
    setError(null);
    try {
      // No team: the turn log only (a team would ask the companion engine for its review, which isn't shown).
      await sendJson('POST', '/api/tutor/review', { file: r.file, ...(format && { format: format.id }) });
      setOpen(r.file);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
    onChange();
  };

  return (
    <Card
      title="Your recordings"
      subtitle="Turn-by-turn log of a recorded game."
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Category</span>
        {named && renaming ? (
          <CategoryName key={named} initial={named} button="Rename" onSave={(to) => void rename(named, to)} onCancel={() => setRenaming(false)} />
        ) : (
          <>
            <CategoryPicker label="Show a category" names={categories} value={category} every onPick={setCategory} />
            {named && (
              <>
                <button type="button" className="text-ink-2 hover:text-ink hover:underline" onClick={() => setRenaming(true)}>
                  Rename
                </button>
                <button type="button" className="text-ink-2 hover:text-ink hover:underline" onClick={() => removeCategory(named)}>
                  Delete category
                </button>
              </>
            )}
          </>
        )}
      </div>
      <RecordBar recs={inCategory} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <label className={`${SUBTLE} cursor-pointer`}>
          Import a video…
          <input
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mkv"
            className="sr-only"
            disabled={!!importing}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyFav} onChange={(e) => setOnlyFav(e.target.checked)} />
          Favorites only
        </label>
        <input
          type="search"
          className={`${INPUT} max-w-xs`}
          placeholder="Search: opponent, Pokémon, won / lost…"
          aria-label="Search recordings"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="flex-1" />
        <button type="button" className={SUBTLE} onClick={() => act(() => sendJson('POST', '/api/tutor/recordings/open'))}>
          Open save folder
        </button>
        <button
          type="button"
          className={SUBTLE}
          title={status?.saveDir}
          onClick={() => act(() => sendJson('POST', '/api/tutor/location/choose'))}
        >
          Set save location…
        </button>
      </div>
      {!all.length ? (
        <Empty>No recordings yet: record a match from the Switch screen (or turn on Auto-record matches), or import a video.</Empty>
      ) : !shown.length ? (
        <Empty>
          {q
            ? 'No recordings match your search.'
            : !inCategory.length
              ? 'No recordings in this category yet: pick it on a recording, or under the Switch screen for new ones.'
              : 'No favorites yet: star a recording to keep it at the top.'}
        </Empty>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li key={r.file} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`rounded px-1 text-lg leading-none ${r.favorite ? 'text-gem' : 'text-ink-2 hover:text-ink'}`}
                  aria-pressed={r.favorite}
                  aria-label={r.favorite ? `Unfavorite ${r.file}` : `Favorite ${r.file}`}
                  title={r.favorite ? 'Unfavorite' : 'Favorite'}
                  onClick={() => star(r)}
                >
                  {r.favorite ? '★' : '☆'}
                </button>
                <span className="min-w-0 flex-1 basis-96 truncate" title={r.file}>
                  <span className="font-medium">{recordingTitle(r)}</span>
                  <ResultBadge result={r.result} />
                  {r.opponent &&
                    (() => {
                      const h = opponentGames(all, r.opponent);
                      return h.games > 1 ? (
                        <button
                          type="button"
                          onClick={() => setQ(r.opponent!)}
                          className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-ink-2 hover:text-ink"
                          title={`Show every recording against ${r.opponent}`}
                        >
                          {h.games} games vs {r.opponent} · {h.won}–{h.lost}
                          {h.draw ? `–${h.draw}` : ''}
                        </button>
                      ) : null;
                    })()}
                  {!r.hasLog && <span className="ml-2 text-xs text-ink-3">no battle seen</span>}
                  <span className="ml-2 text-xs text-ink-3">{r.file}</span>
                </span>
                <span className="text-xs text-ink-3">
                  {dateTime(r.modifiedAt)} · {mb(r.size)}
                </span>
                <CategoryPicker label={`Category of ${r.file}`} names={categories} value={r.category ?? null} onPick={(to) => void move(r, to)} />
                <button
                  type="button"
                  className={SUBTLE}
                  disabled={reviewing}
                  title="Reads the whole recording: its turn log with turn times"
                  onClick={() => start(r)}
                >
                  {reviewing && review?.file === r.file ? 'Analysing…' : r.reviewed ? 'Analyse again' : 'Analyse'}
                </button>
                <button type="button" className={SUBTLE} onClick={() => setOpen(open === r.file ? null : r.file)}>
                  {open === r.file ? 'Hide' : 'Watch'}
                </button>
                {r.hasLog && (
                  <button
                    type="button"
                    className={SUBTLE}
                    title="Their team as far as this recording showed it, with their natures and stat points worked out from your imported team; export it to Sablemetrics"
                    onClick={() => setFoe(foe === r.file ? null : r.file)}
                  >
                    {foe === r.file ? "Hide Opponent's Team" : "View Opponent's Team"}
                  </button>
                )}
                {!r.compressed && (
                  <button
                    type="button"
                    className={SUBTLE}
                    disabled={compressing.has(r.file)}
                    title={`Re-encode as HEVC at the Recording quality setting (${recordingQuality(quality).label}, set under the Switch screen): faster seeking, and usually much smaller`}
                    onClick={() => act(() => sendJson('POST', `${url(r)}/compress`))}
                  >
                    {compressing.has(r.file) ? 'Compressing…' : 'Compress'}
                  </button>
                )}
                <button
                  type="button"
                  className={SUBTLE}
                  disabled={(reviewing && review?.file === r.file) || compressing.has(r.file)}
                  onClick={() => remove(r)}
                >
                  Delete
                </button>
              </div>
              {reviewing && review?.file === r.file && <ReviewProgress job={review} />}
              {review?.file === r.file && review.ok === false && (
                <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap text-xs text-ink-2">{review.output}</pre>
              )}
              {foe === r.file && <OpponentTeam file={r.file} />}
              {open === r.file && (
                <Replay rec={r} version={r.modifiedAt + r.reviewed + review?.finishedAt} startAt={target?.file === r.file ? target.t : undefined} />
              )}
            </li>
          ))}
        </ul>
      )}
      {status?.saveDir && <p className="mt-2 text-xs text-ink-3">Saved in {status.saveDir}</p>}
      {importing && <p className="mt-2 text-sm text-ink-3">{importing}</p>}
      {error && <p className="mt-2 text-sm text-ink-2">{error}</p>}
    </Card>
  );
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** A recording's player with its turn markers (from its turn log): click a turn to jump there;
 * Previous / Next turn, or [ and ], step between them. */
const LEAD_IN = 1; // s before a turn's marker, so its start is on screen
const BUFFER_AHEAD = 4; // s buffered past the jump before playing

/** Whether [t, t + secs] (or to the end) is buffered, so playback from t won't stall (exported for tests). */
export function bufferedAhead(buffered: { length: number; start(i: number): number; end(i: number): number }, t: number, secs: number, duration: number): boolean {
  const until = Number.isFinite(duration) ? Math.min(t + secs, duration - 0.1) : t + secs;
  for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= t + 0.1 && buffered.end(i) >= until) return true;
  return false;
}

/** Playback speeds offered under a replay (exported for tests). */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
const SPEED_KEY = 'sablemetrics.replaySpeed';
const savedSpeed = () => {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return (SPEEDS as readonly number[]).includes(v) ? v : 1;
  } catch {
    return 1;
  }
};
/** The next speed up (dir 1) or down (-1) from `rate`, clamped to SPEEDS (exported for tests). */
export const stepSpeed = (rate: number, dir: 1 | -1) => {
  const i = SPEEDS.findIndex((s) => s >= rate - 1e-9);
  const at = i < 0 ? SPEEDS.length - 1 : i;
  return SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, at + dir))]!;
};
const speedLabel = (s: number) => `${s}×`;

/** The speed buttons under a replay (exported for tests). */
export function PlaybackSpeed({ rate, onRate }: { rate: number; onRate: (r: number) => void }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Playback speed">
      <span className="mr-1 text-xs text-ink-3" title="Shortcuts: < slower, > faster">
        Speed
      </span>
      {SPEEDS.map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={rate === s}
          className={`rounded-md border px-2 py-0.5 text-xs tabular-nums ${
            rate === s ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface-2 text-ink-2 hover:bg-surface'
          }`}
          onClick={() => onRate(s)}
        >
          {speedLabel(s)}
        </button>
      ))}
    </div>
  );
}

function Replay({ rec, version, startAt }: { rec: TutorRecording; version: string; /** Open at this moment (s): a note's link. */ startAt?: number }) {
  const video = useRef<HTMLVideoElement>(null);
  // DLSS draws under the player, whose own picture is moved out of sight so its controls stay on top. The player's own full
  // screen would show only itself, so with DLSS or the FPS counter a button makes it all full screen.
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dlssInfo = useDlssInfo();
  const [dlssSettings] = useState(savedDlss);
  const [fps] = useState(fpsShown);
  const dlss = useDlss(dlssInfo?.live && dlssInfo.available && dlssSettings.on ? video : null, canvas, dlssInfo ? usableDlss(dlssInfo, dlssSettings) : dlssSettings);
  const [rate, setRateState] = useState(savedSpeed);
  const setRate = (r: number) => {
    setRateState(r);
    try {
      localStorage.setItem(SPEED_KEY, String(r));
    } catch {
      /* not remembered this time */
    }
  };
  // Applied to the element whenever it changes, and again once a (re)loaded video's metadata is in
  // (loading a new source resets the rate to 1).
  const applyRate = () => {
    const v = video.current;
    if (v) v.defaultPlaybackRate = v.playbackRate = rate;
  };
  useEffect(applyRate, [rate]);
  const [log, setLog] = useState<TutorGameLog | null>(null);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    if (!rec.hasLog) return setLog(null);
    getJson<TutorGameLog>(`/api/tutor/recordings/${encodeURIComponent(rec.file)}/log`).then(setLog, () => setLog(null));
  }, [rec.file, rec.hasLog, version]);
  const marks = turnMarks(log);
  const [loading, setLoading] = useState<{ text: string; turn: number } | null>(null);
  // While jumping, the browser reports the positions it passes through as it searches the file (the
  // clock seems to run though nothing plays): the highlight stays on the turn being loaded.
  const current = loading ? loading.turn : marks.reduce((c, m, i) => (m.t <= now + LEAD_IN + 0.25 ? i : c), -1);
  const jump = useRef(0); // the latest jump: an older one still waiting gives up
  const opened = useRef(false); // startAt applied once

  /** Jump to a turn without missing its start: pause, seek a moment before it, wait until the browser
   * has really got there and buffered a few seconds ahead (recordings without a seek index, like the
   * browser's WebM, take a while and can land off-target: then seek again), and only then play. */
  const seek = async (i: number) => {
    const m = marks[i];
    if (!m) return;
    await seekTo(m.t - LEAD_IN, m.turn > 0 ? `Loading turn ${m.turn}…` : m.turn === 0 ? 'Loading the leads…' : 'Loading team preview…', i);
  };
  /** Jump to a moment (s), showing `text` and keeping turn `i` highlighted while it loads. */
  const seekTo = async (at: number, text: string, i: number) => {
    const v = video.current;
    if (!v) return;
    const id = ++jump.current;
    const target = Math.max(0, at);
    const stale = () => id !== jump.current;
    v.pause();
    setLoading({ text, turn: i });
    const deadline = Date.now() + 15_000;
    for (let attempt = 0; attempt < 3 && !stale(); attempt++) {
      v.currentTime = target;
      await new Promise<void>((resolve) => {
        const done = () => (v.removeEventListener('seeked', done), resolve());
        v.addEventListener('seeked', done);
        setTimeout(done, 8000);
      });
      if (Math.abs(v.currentTime - target) <= 0.5) break; // landed where asked
    }
    while (!stale() && Date.now() < deadline && !bufferedAhead(v.buffered, target, BUFFER_AHEAD, v.duration))
      await new Promise((r) => setTimeout(r, 100));
    if (stale()) return;
    setLoading(null);
    void v.play().catch(() => {});
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === '[') seek(Math.max(0, current - 1));
    if (e.key === ']') seek(Math.min(marks.length - 1, current + 1));
    if (e.key === '<' || e.key === '>') setRate(stepSpeed(rate, e.key === '>' ? 1 : -1));
  };
  return (
    <div className="mt-2" onKeyDown={onKey}>
      <div ref={frame} className="relative max-w-3xl [&:fullscreen]:max-w-none">
        <canvas ref={canvas} aria-hidden="true" className={`absolute inset-0 h-full w-full rounded-lg bg-black object-contain ${dlss.on ? '' : 'hidden'}`} />
        <video
          ref={video}
          controls={!loading} // its clock moves while the browser searches: hidden until playback resumes
          preload="metadata"
          src={`/api/tutor/recordings/${encodeURIComponent(rec.file)}/video`}
          controlsList={dlss.on || fps ? 'nofullscreen' : undefined}
          className={`relative aspect-video w-full rounded-lg [:fullscreen>&]:aspect-auto [:fullscreen>&]:h-full ${dlss.on ? '[&:not(:fullscreen)]:object-[0_-9999px]' : 'bg-black'}`}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            applyRate();
            setDuration(e.currentTarget.duration || 0);
            if (startAt && !opened.current) {
              opened.current = true;
              void seekTo(startAt - LEAD_IN, 'Loading your note…', current);
            }
          }}
          // The browser's own menu (where it has one) changes it too: keep the buttons in step.
          onRateChange={(e) => {
            const r = e.currentTarget.playbackRate;
            if ((SPEEDS as readonly number[]).includes(r) && r !== rate) setRate(r);
          }}
        />
        {fps && <Fps video={video} drawn={dlss.on ? dlss.drawn : null} />}
        {loading && (
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg bg-black/50 text-sm text-white"
            role="status"
          >
            <span
              className="size-10 animate-spin rounded-full border-4 border-white/30 border-t-white motion-reduce:animate-none"
              aria-hidden="true"
            />
            {loading.text}
          </div>
        )}
      </div>
      {dlssInfo?.live && <DlssStatus info={dlssInfo} on={dlssSettings.on} state={dlss} />}
      {(dlss.on || fps) && (
        <button type="button" className={`${SUBTLE} mt-2`} onClick={() => void frame.current?.requestFullscreen()}>
          Full screen
        </button>
      )}
      {log && <YourTeam log={log} />}
      <PlaybackSpeed rate={rate} onRate={setRate} />
      {!rec.compressed && marks.length > 0 && (
        <p className="mt-1 text-xs text-ink-3">Jumping to turns is slow in this file: Compress it for instant jumps.</p>
      )}
      <TurnMarkers marks={marks} current={current} onSeek={(i) => void seek(i)} />
      <ClipMaker file={rec.file} marks={marks} duration={duration} />
      <ExportVideo file={rec.file} />
      <TurnNotes file={rec.file} marks={marks} now={now + LEAD_IN} onSeek={(t) => void seekTo(t - LEAD_IN, 'Loading your note…', current)} />
      {log && <GameLog log={log} />}
    </div>
  );
}

/**
 * The team you played this match with: the saved team (Teams) holding every one of your Pokémon the recording showed
 * (server opponent.ts), else "Team Not Found". Asked again when your teams change. Exported for tests.
 */
export function YourTeam({ log }: { log: TutorGameLog }) {
  const teams = useApi<unknown[]>('/api/my-teams');
  const [team, setTeam] = useState<{ id: number; name: string } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    sendJson<{ team: { id: number; name: string } | null }>('POST', '/api/my-teams/match', { log }).then(
      (r) => live && setTeam(r.team),
      () => live && setTeam(null),
    );
    return () => {
      live = false;
    };
  }, [log, teams.data]);
  if (team === undefined) return null;
  return (
    <p className="mt-2 text-sm text-ink-2">
      Your team:{' '}
      {team ? (
        <a className="font-semibold text-accent hover:underline" href={href('/tools/teams')}>
          {team.name}
        </a>
      ) : (
        <span className="font-semibold text-ink-3">Team Not Found</span>
      )}
    </p>
  );
}

/** Team preview's bookmark: its own `turn`, before the leads (turn 0). */
export const PREVIEW_MARK = -1;
const PREVIEW_GAP = 5; // s: a start this much before the leads is team preview (logs from before preview_t)

/** A replay's bookmarks: Team Preview (when the recording has it), the leads, then each turn (exported for tests). */
export function turnMarks(log: Pick<TutorGameLog, 'log' | 'preview_t' | 'started_t'> | null): { turn: number; t: number }[] {
  const turns = (log?.log ?? []).filter((t) => t.t != null).map((t) => ({ turn: t.turn, t: t.t as number }));
  const first = turns[0]?.t;
  const preview = log?.preview_t ?? (log?.started_t != null && first != null && first - log.started_t > PREVIEW_GAP ? log.started_t : null);
  return preview != null && (first == null || preview < first) ? [{ turn: PREVIEW_MARK, t: preview }, ...turns] : turns;
}

/** A bookmark's name: Team Preview, Leads, Turn N. */
export const markLabel = (turn: number) => (turn === PREVIEW_MARK ? 'Team Preview' : turn === 0 ? 'Leads' : `Turn ${turn}`);

/** The turn chips under a replay (exported for tests). */
export function TurnMarkers({
  marks,
  current,
  onSeek,
}: {
  marks: { turn: number; t: number }[];
  current: number;
  onSeek: (i: number) => void;
}) {
  if (!marks.length)
    return (
      <p className="mt-2 text-xs text-ink-3">
        No turn markers yet: they come from the Auto Match Recorder, or from analysing the recording.
      </p>
    );
  return (
    <div className="mt-2 flex max-w-3xl flex-wrap items-center gap-1.5" role="group" aria-label="Jump to a turn">
      <button type="button" className={SUBTLE} disabled={current <= 0} onClick={() => onSeek(current - 1)}>
        ‹ Previous turn
      </button>
      {marks.map((m, i) => (
        <button
          key={m.turn}
          type="button"
          aria-current={i === current ? 'true' : undefined}
          className={`rounded-md border px-2 py-1 text-xs ${i === current ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface-2 text-ink-2 hover:bg-surface'}`}
          onClick={() => onSeek(i)}
        >
          {markLabel(m.turn)} <span className="opacity-70">{clock(m.t)}</span>
        </button>
      ))}
      <button type="button" className={SUBTLE} disabled={current >= marks.length - 1} onClick={() => onSeek(current + 1)}>
        Next turn ›
      </button>
    </div>
  );
}

const name = (w: { actor: string; foe: boolean }) => `${w.foe ? 'the opposing ' : ''}${w.actor}`;

/** A speed clue in words: "Staraptor > the opposing Pelipper > Incineroar (entry abilities)". */
export function describeClue(c: TutorSpeedClue): string {
  // "moves" (the usual case: who moved first) goes without saying; the other ways are worth naming.
  const notes = [...(c.how === 'moves' ? [] : [c.how]), ...(c.trick_room ? ['Trick Room, so reversed'] : []),
    ...(c.tailwind?.length ? [`with ${c.tailwind.map((s) => (s === 'foe' ? 'their' : 'your')).join(' and ')} Tailwind`] : [])];
  return `${c.order.map(name).join(' > ')}${notes.length ? ` (${notes.join(', ')})` : ''}`;
}

/** The whole turn log as plain text, as the page shows it ('' when nothing was read). Exported for tests. */
export function logText(log: Pick<TutorGameLog, 'log' | 'speed'>): string {
  const lines = narrate(log.log);
  return log.log
    .filter((t) => t.events.length)
    .map((t) =>
      [
        t.turn ? `Turn ${t.turn}` : 'Leads',
        ...(lines.get(t.turn) ?? []).map((l) => (l.sub ? `    ↳ ${l.text}` : `  ${l.text}`)),
        ...(log.speed ?? []).filter((c) => c.turn === t.turn).map((c) => `  Speed: ${describeClue(c)}`),
      ].join('\n'),
    )
    .join('\n\n');
}

function CopyLog({ text }: { text: string }) {
  const [said, setSaid] = useState('Copy Log');
  const say = (s: string) => {
    setSaid(s);
    setTimeout(() => setSaid('Copy Log'), 2000);
  };
  return (
    <button type="button" className={`${SUBTLE} mb-2`} onClick={() => void navigator.clipboard.writeText(text).then(() => say('Copied'), () => say('Couldn’t copy'))}>
      {said}
    </button>
  );
}

function GameLog({ log }: { log: TutorGameLog }) {
  const lines = narrate(log.log);
  const text = logText(log);
  return (
    <div className="mt-2 grid gap-3 text-sm md:grid-cols-2">
      <div>
        {text && <CopyLog text={text} />}
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">
          Turn log <span className="font-normal normal-case tracking-normal"><span className="text-up">you</span> · <span className="text-down">opponent</span></span>
        </h3>
        {log.log
          .filter((t) => t.events.length)
          .map((t) => (
            <div key={t.turn} className="mb-1">
              <b>{t.turn ? `Turn ${t.turn}` : 'Leads'}</b>
              <ul className="pl-3">
                {(lines.get(t.turn) ?? []).map((l, i) => (
                  <li key={i} className={`${l.sub ? 'pl-4 text-xs' : ''} ${l.side === 'you' ? 'text-up' : l.side === 'foe' ? 'text-down' : 'text-ink-2'}`}>
                    {l.sub ? '↳ ' : ''}
                    {l.text}
                  </li>
                ))}
                {(log.speed ?? [])
                  .filter((c) => c.turn === t.turn)
                  .map((c, i) => (
                    <li key={`s${i}`} className="text-ink-3" title="What the order of actions says about Speed">
                      Speed: {describeClue(c)}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
      </div>
      {/* A log may carry the companion engine's review (log.review, from a Mac with it installed): not shown here. */}
    </div>
  );
}

/** How far the analysis of a recording has got: the share of the video read, then finishing the log. */
function ReviewProgress({ job }: { job: TutorReviewJob }) {
  const p = job.progress;
  const pct = p && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : null;
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const label = !p
    ? 'Starting: opening the video…'
    : p.stage === 'review'
      ? 'Video read. Finishing the turn log…'
      : `Reading the video: ${mmss(p.done)} of ${mmss(p.total)}`;
  return (
    <div className="mt-1.5" role="status" aria-live="polite">
      <div
        className="h-1.5 overflow-hidden rounded bg-surface-2"
        role="progressbar"
        aria-label="Analysis progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
      >
        <div
          className={`h-1.5 rounded bg-accent transition-[width] duration-500 ${pct == null || p?.stage === 'review' ? 'animate-pulse' : ''}`}
          style={{ width: `${pct ?? 5}%` }}
        />
      </div>
      <p className="mt-0.5 text-xs text-ink-3">{label}</p>
    </div>
  );
}
