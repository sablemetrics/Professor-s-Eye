# Professor's Eye: project map

Read [CLAUDE.md](CLAUDE.md) (rules) and [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) (plan, Progress Log) first.

## What runs where

| Piece | Code | Where |
| --- | --- | --- |
| The app window | `app/src/main.ts` (Electron main process) | loads the local server's page |
| Local server | `server/src/app.ts`: the recordings API (`routes/tutor.ts`), the optional companion link (`sablemetrics.ts`), the page (`routes/web.ts`) | 127.0.0.1, a free port (the app), or 3002 (`npm start -w server`) |
| The page | `web/` (React + Tailwind, Vite): `App.tsx` shell, `MatchRecorderPage` / `MatchViewerPage` / `MatchScreen` | in the window |
| Screen reader | `sim/` (Python): `sim/tutor`, the `sim/__main__.py` CLI and `sim/db.py` (names) | child processes of the server: `python -m sim tutor watch|log` |
| Match detector | `sim tutor watch <frames folder> --port 8795` | started by the page's Auto-record; reads the frames the page posts |

Flow: capture card → the page's camera stream (Switch screen, `MatchScreen.tsx`) → MediaRecorder chunks →
`POST /api/tutor/recording/chunk` → the recordings folder. Auto-record also posts frames
(`POST /api/tutor/frame`) to the detector, which reads them (`ocr.py` → `frames.py` → `tracker.py`) and
says when a match starts / ends and each turn's time. After a recording: compress (ffmpeg), turn log
(`sim tutor log`, saved as `<name>.log.json`), shown in Match Viewer (`turnLog.ts` narrates it).

## Workspaces (npm workspaces, TypeScript, ES modules)

- `shared/` (shared code): types and game mechanics; Professor's Eye uses `shared/src/tutor.ts`, the damage engine and a few types.
- `server/`: `app.ts` (buildServer), `platform.ts` (each OS: Python path, compress, open folder, folder
  picker), `sablemetrics.ts` (optional companion link, off when nothing is installed), `sharedDb.ts` (the game database read directly, read-only, when one is in the data folder: formats, the Pokémon index and translated names via `readOnly.ts`, and View Opponent's Team's game data; `sim/dex.json` is the bundled fallback), `gameData.ts` (the published database, github.com/sablemetrics/database's `data/` CSV files from the Pokedex app, pulled as they are into the data folder's `Database/data/` at start and read directly by the reader (`sim/db.py`, `PROFEYE_GAME_DATA`) and View Opponent's Team; first choice for game data), `routes/teamFolder.ts` (saved teams in the data folder's `Teams/`),
  `paths.ts` (`PROFEYE_ROOT`, `PROFEYE_DATA_DIR`), `routes/tutor.ts` + `routes/web.ts`.
- `web/`: `App.tsx`, `main.tsx`, `components/ToolsTabs.tsx` (the tabs), the pages, `MatchScreen.tsx`, `ui.tsx`, `lib/*` and `index.css`.
- `app/`: `main.ts`, `reader.ts` (the reader's Python: finds Python 3.10+, keeps a venv with numpy in the
  user data folder), `build.mjs` (esbuild bundle with the server inside; ffmpeg / ffprobe for this OS into
  `dist/bin`; the Apple Vision helper on a Mac).
- `sim/` (Python, not a workspace): `tutor/` (the reader); `db.py` (its game data: the pulled published CSVs, else the shared database, else `names.db` / `dex.json` from `scripts/export_names.py`).

## Commands

```sh
npm start                  # build page + app, open it
npm test                   # vitest: server/test, web/test, app/test
npm run test:py            # sim.tutor.test_match, sim.tutor.test_tutor (Vision; Mac)
npm run typecheck
npm run dist -w app        # package (app/release/); --smoke on the packaged binary checks it starts
python3 scripts/export_names.py
```

## Where to change X

| Change | Where |
| --- | --- |
| The recording / viewer screens | `web/src/components/MatchScreen.tsx`, the two pages |
| Recording categories | `server/src/routes/tutor.ts` (`categories.json` in the save folder), `web/src/components/Categories.tsx`, used in `MatchScreen.tsx` |
| What the reader understands | `sim/tutor/frames.py`, `tracker.py` |
| Team preview (icons, badges, gender, your cards) | `sim/tutor/preview.py`; reference icons `sim/icons/` from `npm run icons` (`scripts/import_icons.py`, PokeAPI HOME renders, not committed); rows settled by the battle in `tracker.settled_preview` |
| OCR (per OS) | `sim/tutor/ocr.py`: Vision on a Mac, Tesseract elsewhere, `TUTOR_OCR` overrides |
| An OS-specific step (folder picker, encoder) | `server/src/platform.ts` (Professor's Eye only) |
| DLSS (Windows, GeForce RTX) | the helper `native/dlss/` (C++; `app/build.mjs` builds it into `dist/bin` when Visual Studio's C++ tools are there), exports and `GET /api/capabilities` in `server/src/dlss.ts`, every video shown (live, stream window, pop-out, replays) `app/src/dlssLive.ts` + `preload.ts` → `web/src/lib/dlss.ts` (finished frames go from the helper straight to the page over a loopback connection; never as shared GPU textures, which hung the driver), settings `web/src/pages/SettingsPage.tsx`, the rest of the controls `web/src/components/Dlss.tsx`; FPS counter for every video, with or without DLSS: `web/src/components/Fps.tsx` |
| Results Log and its matchups (your record and knockouts against each Pokémon they brought) | `server/src/results.ts` (`battleNames`: misread names and nicknames; `knockouts`), `web/src/pages/ResultsLogPage.tsx` (`matchups`) |
| The companion link | `server/src/sablemetrics.ts` |
| Your team, View Opponent's Team | `server/src/opponent.ts` (`/api/my-teams`, `/api/opponent-team`: best-matching team, mismatch), the calcs `server/src/reverse.ts` (game data `sim/dex.json` from `npm run names`), `web/src/components/MyTeam.tsx`, `OpponentTeam.tsx` |
| Window, permissions, packaging | `app/src/main.ts`, `app/package.json` `build` |

## Gotchas

- **DLSS DLLs aren't in the repository** (`/dlss/` is ignored: `nvngx_dlss.dll`, `nvngx_dlssg.dll`, and for DLSS 5 the user's own `nvngx_dlssnr.dll`; never ship them; the packaged app reads them from `ProfessorsEye/dlss` in the save folder). They're looked for in
  `PROFEYE_DLSS_DIR`, the project's `dlss/`, then `dlss/` in the app's data folder (`ProfessorsEye/dlss`, for a packaged app).
  NVIDIA's runtime loads every `nvngx_*.dll` in that folder at start, so the helper first checks all their signatures and
  leaves DLSS off if one isn't as NVIDIA signed it. No DLLs, card or helper: no DLSS controls.
- **The project folder is `Professors Eye`, with no apostrophe.** electron-builder refuses an output path with shell-special characters ("Invalid output directory"), so `npm run mac-app` and `dist:*` fail under a folder named `Professor's Eye`. The app keeps the apostrophe; code names are `profeye` (packages `@profeye/*`, `PROFEYE_*` variables) and `professorseye` (the save-folder id, `ProfessorsEye/`; bundle id `com.sablemetrics.professorseye`). In TypeScript and JavaScript, write the name in double quotes.
- **Shared files stay general.** A shared file that needs something Professor's Eye-specific gets it through an
  option or a same-named module (e.g. `paths.ts`, `ToolsTabs.tsx`, `sim/db.py`), never an edit.
- **npm 11 skips install scripts** not in `allowScripts` (package.json lists esbuild, ffmpeg-static,
  electron, electron-winstaller). If Electron is missing: `node node_modules/electron/install.js`.
- Run Electron with `ELECTRON_RUN_AS_NODE` unset (some shells inherit it): `env -u ELECTRON_RUN_AS_NODE`.
- **Packaging per OS:** ffmpeg-static / ffprobe-static download the binary for the OS you build on, so build
  each OS's package on that OS (CI matrix). Builds are unsigned (Gatekeeper / SmartScreen warn).
- The reader without names (`sim/names.db`) misreads team preview text: the match self-check catches it.
- `sim/tutor/test_tracker.py` and `advice.py` need a companion engine and meta database that aren't part of this repository: not run here.
