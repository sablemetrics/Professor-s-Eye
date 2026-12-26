import { useState } from 'react';
import { DlssBlocked, DlssOptions } from '../components/Dlss';
import { fpsShown, showFps } from '../components/Fps';
import { ToolsTabs } from '../components/ToolsTabs';
import { Card } from '../components/ui';
import { saveDlss, savedDlss, useDlssInfo } from '../lib/dlss';
import { useT } from '../lib/i18n';

/** Tools › Settings: the FPS counter, and DLSS where it can run, for every video in the app. */
export function SettingsPage() {
  const t = useT();
  const info = useDlssInfo();
  const [value, setValue] = useState(savedDlss);
  const [fps, setFps] = useState(fpsShown);
  const change = (v: typeof value) => {
    saveDlss(v);
    setValue(v);
  };
  return (
    <div className="space-y-4">
      <ToolsTabs active="settings" />
      <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Settings')}</h1>
      <Card title="Video" subtitle="For every video: the Switch screen, its other windows and replays.">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={fps}
            onChange={(e) => {
              showFps(e.target.checked);
              setFps(e.target.checked);
            }}
          />
          Show an FPS counter
        </label>
        <p className="mt-2 text-xs text-ink-3">
          Counts the different pictures shown each second, so a still screen reads low.
          {info?.available && info.live && info.maxFps > 0 && ' DLSS raises it only with Frame Generation on.'}
        </p>
      </Card>
      {info && (
        <Card title="DLSS" subtitle="For every video: the Switch screen, its stream window and replays.">
          {info.available ? (
            <>
              {info.live && (
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="checkbox" checked={value.on} onChange={(e) => change({ ...value, on: e.target.checked })} />
                  Use DLSS on every video
                </label>
              )}
              <DlssOptions info={info} value={value} onChange={change} idPrefix="dlss" />
              <p className="mt-3 text-xs text-ink-3">
                Recordings always keep the capture card’s own picture. To save a video with these settings, choose Export with current DLSS settings under a replay in
                Match Viewer; it works with the switch above off too.
                {value.fps > 0 && ' Frame Generation holds the live picture back by up to 1/30 s.'}
              </p>
            </>
          ) : (
            <DlssBlocked info={info} />
          )}
        </Card>
      )}
    </div>
  );
}
