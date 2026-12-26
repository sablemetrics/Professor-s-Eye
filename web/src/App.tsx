import { GameNamesProvider } from "./lib/gameNamesProvider";
import { GlobeIcon } from "./components/icons";
import { WinLossDraw } from "./components/WinLossDraw";
import { useApi } from "./lib/api";
import {
  LanguageOptions,
  LanguageProvider,
  useLang,
  useSelectLanguageLabel,
  type Lang,
} from "./lib/languages";
import { FormatProvider } from "./lib/format";
import { section, useRoute } from "./lib/router";
import { MatchRecorderPage } from "./pages/MatchRecorderPage";
import { MatchViewerPage } from "./pages/MatchViewerPage";
import { ResultsLogPage } from "./pages/ResultsLogPage";
import { ReviewPage } from "./pages/ReviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TeamsPage } from "./pages/TeamsPage";
import { OverlayPage } from "./pages/OverlayPage";

/** GET /api/profeye (server/src/app.ts ProfEyeStatus). */
export interface ProfEyeStatus {
  version: string;
  os: string;
  reader: boolean;
  ocr: "vision" | "tesseract";
  /** A companion app's review of your moves, when one is on this computer (never named on the page). */
  billbot: { found: boolean; review: boolean };
  database: boolean;
  /** The published database's game data is pulled (Professor's Eye downloads it at start). */
  gameData: boolean;
  dataDir: string;
}

/** The page for a route: Match Recorder by default (exported for tests). */
export function pageFor(route: string) {
  if (route.startsWith("/tools/viewer")) return <MatchViewerPage />;
  if (route.startsWith("/tools/results")) return <ResultsLogPage />;
  if (route.startsWith("/tools/review")) return <ReviewPage />;
  if (route.startsWith("/tools/teams")) return <TeamsPage />;
  if (route.startsWith("/tools/settings")) return <SettingsPage />;
  return <MatchRecorderPage />;
}

/** What Professor's Eye can do on this computer, in a line (exported for tests). */
export function statusText(s: ProfEyeStatus): string[] {
  const out: string[] = [];
  if (!s.reader)
    out.push(
      "Auto recording and turn logs need the screen reader: it is being set up (Python 3 and numpy).",
    );
  else if (s.ocr === "tesseract") out.push("Screen reading: Tesseract OCR.");
  if (!s.gameData && !s.database)
    out.push(
      "No Pokémon data downloaded yet: Professor's Eye gets it from the published Sablemetrics database when it starts (it needs the internet once). Until then it uses the copy it came with.",
    );
  return out;
}

/** The language menu in the header: each language with its flag (lib/languages.tsx, shared with Sablemetrics). */
export function LanguageSelect() {
  const { lang, setLang } = useLang();
  const label = useSelectLanguageLabel();
  return (
    <label
      className="flex items-center gap-1.5 text-sm text-ink-2"
      title={label}
    >
      <GlobeIcon className="size-4 shrink-0" />
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        aria-label={label}
        className="rounded-lg border border-line bg-surface-2 py-1 pr-6 pl-2 text-sm text-ink"
      >
        <LanguageOptions />
      </select>
    </label>
  );
}

/**
 * Professor's Eye: Sablemetrics' Match Recorder and Match Viewer as an app of their own. The pages are
 * Sablemetrics' (shared files); this shell adds the header and the status line.
 */
export function App() {
  const route = useRoute();
  const status = useApi<ProfEyeStatus>("/api/profeye").data;
  // The stream overlay is a bare, transparent page for OBS: no header, no app background.
  if (route.startsWith("/overlay")) return <OverlayPage />;
  return (
    <LanguageProvider>
      <GameNamesProvider>
        <FormatProvider>
          <div className="min-h-screen bg-bg text-ink">
            <header className="border-b border-line bg-surface px-4 py-2">
              <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
                <a
                  href="#/tools/recorder"
                  className="text-base font-bold tracking-tight"
                >
                  Professor's Eye
                </a>
                <div className="flex flex-wrap items-center gap-3">
                  {status && (
                    <p
                      className="text-xs text-ink-3"
                      data-section={section(route)}
                    >
                      {statusText(status).join(" ")}
                    </p>
                  )}
                  <LanguageSelect />
                  <WinLossDraw />
                </div>
              </div>
            </header>
            <main className="mx-auto max-w-6xl px-4 py-4">
              {pageFor(route)}
            </main>
          </div>
        </FormatProvider>
      </GameNamesProvider>
    </LanguageProvider>
  );
}
