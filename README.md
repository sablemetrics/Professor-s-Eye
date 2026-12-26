# Professor's Eye

Record your **Pokémon Champions** matches from the Switch (through a capture card), with a turn-by-turn
log of what happened: who moved, the damage and HP, what caused it. Watch them back with a marker on
every turn. A desktop app for macOS, Windows and Linux; Android and iOS are planned.

It is a practice and review tool: it records and reads your own games. It gives no advice while you play.

## Use

1. Plug in the capture card and open Professor's Eye. Allow the camera and microphone (the card is both).
2. **Match Recorder:** turn the Switch screen on, then Record, or **Auto-record matches** (starts at team
   preview, stops after the result, with turn markers).
3. **Match Viewer:** your recordings: play them (speed controls, turn markers), the turn log, search,
   favourites, categories (one per tournament, say), compress, delete, or import a video (an OBS recording, …).
4. **Streamer Mode** covers the screens that show your plans, and can open a second, covered window for OBS.

The screen reader (auto recording and turn logs) needs **Python 3.10+** on the computer: Professor's Eye sets
up its own environment the first time (a minute). On Windows and Linux it also needs
**[Tesseract OCR](https://github.com/tesseract-ocr/tesseract)** (Windows: the UB Mannheim installer;
Linux: `tesseract-ocr` from your package manager). macOS reads the screen with Apple Vision.

## Develop

```sh
npm install                     # then, if npm skipped Electron's download: node node_modules/electron/install.js
python3 -m venv sim/.venv && sim/.venv/bin/pip install -r sim/requirements.txt
npm start                       # build the page and the app, open it
npm test && npm run test:py     # TypeScript tests; the screen reader's self-checks
npm run typecheck
npm run dist -w app             # package for this OS (app/release/); dist:mac / dist:win / dist:linux
```

Browser-only development: `npm start -w server` (port 3002) and `npm run dev` (Vite, port 5174).

Refresh `sim/names.db` (the names the reader checks text against) and `sim/dex.json` with
`python3 scripts/export_names.py`.

[AGENTS.md](AGENTS.md) maps the code; [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) has the plan and the
progress log.

**Mac app:** `Professor's Eye.app` in the project root folder (next to `CLAUDE.md`) is the real app: double-click it, no command line. `npm run mac-app` rebuilds it from the current code (icon: `scripts/mac/icon.svg`); re-run it after any change to the app, since the .app is a snapshot. Its data is in the user data folder that `npm start` uses too.
