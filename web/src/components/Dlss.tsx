import { useEffect, useState } from 'react';
import { getJson, sendJson } from '../lib/api';
import { DLSS_MODELS, dlssSummary, savedDlss, usableDlss, useDlssInfo, type DlssInfo, type DlssSettings, type DlssState } from '../lib/dlss';
import { href } from '../lib/router';

type Value = DlssSettings & { on: boolean };

/** The DLSS settings, on the Settings page (exported for tests). */
export function DlssOptions({ info, value, onChange, idPrefix }: { info: DlssInfo; value: Value; onChange: (v: Value) => void; idPrefix: string }) {
  const set = (change: Partial<Value>) => onChange({ ...value, ...change });
  const row = 'flex flex-wrap items-center gap-2';
  const label = 'w-32 shrink-0 text-ink-2';
  const id = (k: string) => `${idPrefix}-${k}`;
  return (
    <div className="mt-2 grid gap-2 text-sm">
      <div className={row}>
        <label className={label} htmlFor={id('height')}>Resolution</label>
        <select id={id('height')} className="input w-auto" value={value.height} onChange={(e) => set({ height: Number(e.target.value) as Value['height'] })}>
          <option value={0}>Same as the source</option>
          <option value={1440}>1440p</option>
          <option value={2160}>4K (2160p)</option>
        </select>
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={value.upscale} onChange={(e) => set({ upscale: e.target.checked })} />
          DLSS Super Resolution
        </label>
      </div>
      {value.upscale && (
        <div className={row}>
          <label className={label} htmlFor={id('model')}>Model</label>
          <select id={id('model')} className="input w-auto" value={value.model} onChange={(e) => set({ model: Number(e.target.value) })}>
            {DLSS_MODELS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </div>
      )}
      {info.maxFps > 0 && (
        <div className={row}>
          <label className={label} htmlFor={id('fps')}>Frame Generation</label>
          <select id={id('fps')} className="input w-auto" value={Math.min(value.fps, info.maxFps)} onChange={(e) => set({ fps: Number(e.target.value) as Value['fps'] })}>
            <option value={0}>Off</option>
            {([60, 120, 180] as const).filter((f) => f <= info.maxFps).map((f) => (
              <option key={f} value={f}>Up to {f} fps</option>
            ))}
          </select>
          <span className="text-xs text-ink-3">The game draws 30 a second: 60 already looks smoother.</span>
        </div>
      )}
      <div className={row}>
        <label className={label} htmlFor={id('sharpen')}>Sharpening</label>
        <input id={id('sharpen')} type="range" min={0} max={1} step={0.05} value={value.sharpen} className="w-40" aria-valuetext={`${Math.round(value.sharpen * 100)}%`} onChange={(e) => set({ sharpen: Number(e.target.value) })} />
        <span className="text-xs tabular-nums text-ink-3">{Math.round(value.sharpen * 100)}%</span>
      </div>
      <NeuralOptions info={info} value={value} set={set} id={id} />
      {(value.upscale || value.fps > 0 || value.neural) && (
        <label className="flex items-center gap-2 text-xs text-ink-2" title="DLSS needs to know how things move; a video doesn’t say, so it’s estimated from the picture. Turn it off if you see smearing.">
          <input type="checkbox" checked={value.motion} onChange={(e) => set({ motion: e.target.checked })} />
          Follow movement
        </label>
      )}
    </div>
  );
}

const NEURAL = [
  ['neuralIntensity', 'Strength'],
  ['neuralTone', 'Light and colour'],
  ['neuralStructure', 'Detail'],
  ['neuralSkin', 'Skin detail'],
] as const;

/** DLSS 5's controls, or how to add it: its DLL doesn't come with the app. */
function NeuralOptions({ info, value, set, id }: { info: DlssInfo; value: Value; set: (change: Partial<Value>) => void; id: (k: string) => string }) {
  if (!info.neural)
    return (
      <p className="text-xs text-ink-3">
        DLSS 5 isn’t included. To use it, put your own <code>nvngx_dlssnr.dll</code> (as NVIDIA signed it) in <code className="break-all">{info.folder}</code> and restart the app.
      </p>
    );
  return (
    <>
      <label className="flex items-center gap-2 text-xs text-ink-2" title="Redraws the picture’s light and materials with AI: expect it to change how Pokémon look.">
        <input type="checkbox" checked={value.neural} onChange={(e) => set({ neural: e.target.checked })} />
        DLSS 5 neural rendering
      </label>
      {value.neural && (
        <div className="grid gap-2 border-l border-line pl-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="w-32 shrink-0 text-ink-2" htmlFor={id('style')}>Style</label>
            <select id={id('style')} className="input w-auto" value={value.neuralStyle} onChange={(e) => set({ neuralStyle: Number(e.target.value) as Value['neuralStyle'] })}>
              {([0, 1, 2] as const).map((n) => (
                <option key={n} value={n}>{n ? `Style ${n + 1} (stronger)` : 'Style 1'}</option>
              ))}
            </select>
          </div>
          {NEURAL.map(([k, name]) => (
            <div key={k} className="flex flex-wrap items-center gap-2">
              <label className="w-32 shrink-0 text-ink-2" htmlFor={id(k)}>{name}</label>
              <input id={id(k)} type="range" min={0} max={1} step={0.05} value={value[k]} className="w-40" aria-valuetext={`${Math.round(value[k] * 100)}%`} onChange={(e) => set({ [k]: Number(e.target.value) })} />
              <span className="text-xs tabular-nums text-ink-3">{Math.round(value[k] * 100)}%</span>
            </div>
          ))}
          <label className="flex items-center gap-2 text-xs text-ink-2">
            <input type="checkbox" checked={value.neuralMask} onChange={(e) => set({ neuralMask: e.target.checked })} />
            Automatic masking
          </label>
        </div>
      )}
    </>
  );
}

/** A file in the DLSS folder keeps DLSS off (exported for tests). */
export function DlssBlocked({ info }: { info: DlssInfo }) {
  return (
    <p className="text-xs text-ink-2">
      <b className="text-ink">DLSS is off.</b> {info.reason} <span className="break-all text-ink-3">({info.folder})</span>
    </p>
  );
}

/** Under a video: whether DLSS is on and what it's doing, with the way to its settings (`link` false: not now). */
export function DlssStatus({ info, on, state, link = true }: { info: DlssInfo; on: boolean; state: DlssState | null; link?: boolean }) {
  let text = 'on';
  if (!info.available || !on) text = 'off';
  else if (state?.error) text = `stopped, showing the plain picture: ${state.error}`;
  else if (state?.size) text = `${state.size.width} × ${state.size.height}${state.ms ? `, ${state.ms.toFixed(1)} ms a frame` : ''}`;
  else if (state) text = 'starting…';
  return (
    <p className="mt-2 text-xs text-ink-3">
      DLSS: <span role="status">{text}</span>
      {link && (
        <>
          {' · '}
          <a className="text-accent hover:underline" href={href('/tools/settings')}>
            Settings
          </a>
        </>
      )}
    </p>
  );
}

interface Job { file: string; output: string; progress: number; finishedAt: string | null; error: string | null }

/** Under a replay: save a copy of the recording, as it is or (where DLSS runs) with the DLSS settings applied. */
export function ExportVideo({ file }: { file: string }) {
  const info = useDlssInfo();
  const [saved] = useState(savedDlss); // changed on the Settings page, never while this is showing
  const [picked, setPicked] = useState<'raw' | 'dlss'>(saved.on ? 'dlss' : 'raw');
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/tutor/recordings/${encodeURIComponent(file)}/export`;
  const running = !!job && !job.finishedAt;
  useEffect(() => {
    let alive = true;
    const poll = () => getJson<{ job: Job | null }>(url).then((r) => alive && setJob(r.job), () => {});
    void poll(); // one may be running from before
    const t = running ? setInterval(poll, 1000) : undefined;
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [url, running]);
  const settings = info?.available ? usableDlss(info, saved) : null;
  const start = async () => {
    setError(null);
    try {
      setJob(await sendJson<Job>('POST', url, picked === 'dlss' && settings ? { settings } : {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const pct = Math.round((job?.progress ?? 0) * 100);
  return (
    <div className="mt-3 rounded-lg border border-line p-3">
      <h3 className="text-sm font-semibold">Export</h3>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
        {settings && (
          <div role="group" aria-label="What to export" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-surface-2 p-0.5">
            {([['raw', 'Export Raw'], ['dlss', 'Export with Current DLSS settings']] as const).map(([k, name]) => (
              <button
                key={k}
                type="button"
                aria-pressed={picked === k}
                disabled={running}
                onClick={() => setPicked(k)}
                className={`rounded-md px-3 py-1 text-sm font-medium ${picked === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2'}`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={() => void start()} disabled={running} className="rounded-md bg-accent px-3 py-1 text-sm font-semibold text-accent-ink disabled:opacity-50">
          {running ? 'Exporting…' : 'Export'}
        </button>
        {running && (
          <>
            <progress max={100} value={pct} aria-label="Export progress" />
            <span className="text-xs tabular-nums text-ink-3">{pct}%</span>
            <button type="button" className="text-xs text-accent hover:underline" onClick={() => void sendJson('DELETE', url)}>
              Cancel
            </button>
          </>
        )}
      </div>
      <p className="mt-2 text-[11px] text-ink-3">
        {picked === 'dlss' && settings ? (
          <>
            {dlssSummary(settings)}.{' '}
            <a className="text-accent hover:underline" href={href('/tools/settings')}>
              Change
            </a>
          </>
        ) : (
          'A copy of the recording as it is.'
        )}{' '}
        Makes a new video; the recording isn’t changed.
      </p>
      {job?.finishedAt && !job.error && <p className="mt-2 text-xs text-ink-2">Saved in the Exports folder beside your recordings: {job.output}</p>}
      {(error ?? job?.error) && <p className="mt-2 text-xs text-down">{error ?? job?.error}</p>}
    </div>
  );
}
