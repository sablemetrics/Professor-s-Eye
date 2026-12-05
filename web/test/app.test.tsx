import { describe, expect, it } from 'vitest';
import { pageFor, statusText, type ProfEyeStatus } from '../src/App';
import { MatchRecorderPage } from '../src/pages/MatchRecorderPage';
import { MatchViewerPage } from '../src/pages/MatchViewerPage';
import { TutorPage } from '../src/pages/TutorPage';
import { ReviewPage } from '../src/pages/ReviewPage';
import { TOOLS } from '../src/components/ToolsTabs';

const S: ProfEyeStatus = {
  version: '0.1.0',
  os: 'linux',
  reader: true,
  ocr: 'vision',
  billbot: { found: false, review: false },
  database: true,
  dataDir: '/d',
};

describe("Professor's Eye’s shell", () => {
  it('routes the shared pages, Match Recorder by default', () => {
    expect(pageFor('/').type).toBe(MatchRecorderPage);
    expect(pageFor('/tools/recorder').type).toBe(MatchRecorderPage);
    expect(pageFor('/tools/viewer').type).toBe(MatchViewerPage);
    expect(pageFor('/tools/tutor').type).toBe(TutorPage);
    expect(TOOLS.map((t) => t.path)).toEqual(['/tools/recorder', '/tools/tutor', '/tools/viewer', '/tools/review', '/tools/results']);
    expect(pageFor('/tools/review').type).toBe(ReviewPage);
  });

  it('says what it can do on this computer', () => {
    expect(statusText(S)).toEqual(['Live Tutor and match reviews need BillBot on this computer.']);
    expect(statusText({ ...S, reader: false })[0]).toMatch(/being set up/);
    expect(statusText({ ...S, ocr: 'tesseract' })[0]).toBe('Screen reading: Tesseract OCR.');
    expect(statusText({ ...S, billbot: { found: true, review: true } })[0]).toMatch(/BillBot: found/);
    expect(statusText({ ...S, database: false })[0]).toMatch(/No Sablemetrics database yet/);
  });
});
