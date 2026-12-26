import { describe, expect, it } from 'vitest';
import { pageFor, statusText, type ProfEyeStatus } from '../src/App';
import { MatchRecorderPage } from '../src/pages/MatchRecorderPage';
import { MatchViewerPage } from '../src/pages/MatchViewerPage';
import { ReviewPage } from '../src/pages/ReviewPage';
import { SettingsPage } from '../src/pages/SettingsPage';
import { TOOLS } from '../src/components/ToolsTabs';

const S: ProfEyeStatus = {
  version: '0.1.0',
  os: 'linux',
  reader: true,
  ocr: 'vision',
  billbot: { found: false, review: false },
  database: true,
  gameData: true,
  dataDir: '/d',
};

describe("Professor's Eye’s shell", () => {
  it('routes the shared pages, Match Recorder by default', () => {
    expect(pageFor('/').type).toBe(MatchRecorderPage);
    expect(pageFor('/tools/recorder').type).toBe(MatchRecorderPage);
    expect(pageFor('/tools/viewer').type).toBe(MatchViewerPage);
    expect(pageFor('/tools/tutor').type).toBe(MatchRecorderPage); // the Live Tutor is gone: old links land on the recorder
    expect(TOOLS.map((t) => t.path)).toEqual(['/tools/recorder', '/tools/viewer', '/tools/teams', '/tools/review', '/tools/results', '/tools/settings']);
    expect(pageFor('/tools/settings').type).toBe(SettingsPage);
    expect(pageFor('/tools/review').type).toBe(ReviewPage);
  });

  it('says what it can do on this computer', () => {
    expect(statusText(S)).toEqual([]);
    expect(statusText({ ...S, reader: false })[0]).toMatch(/being set up/);
    expect(statusText({ ...S, ocr: 'tesseract' })[0]).toBe('Screen reading: Tesseract OCR.');
    // The companion engine is never named on the page, found or not.
    for (const billbot of [{ found: true, review: true }, { found: false, review: false }])
      expect(statusText({ ...S, billbot }).join(' ')).not.toMatch(/billbot|live tutor/i);
    expect(statusText({ ...S, database: false, gameData: false })[0]).toMatch(/No Pokémon data downloaded yet/);
    expect(statusText({ ...S, database: false })).toEqual([]); // the pulled game data is enough
  });
});
