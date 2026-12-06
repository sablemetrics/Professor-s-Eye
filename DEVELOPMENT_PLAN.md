# Professor's Eye: development plan

## 1. Purpose

Professor's Eye records Pokémon Champions matches from the Switch and turns them into something to review: the
video with turn markers and a turn-by-turn log (moves, damage, HP, causes). It is also the base for a
phone / tablet version.

## 2. Principles

- **Shared code stays general.** `shared/` holds types and game mechanics; app-specific code lives in its own
  files (CLAUDE.md lists them).
- **Practice and review, not cheating.** Records and reads your own games; no advice during a match.
- **Every OS.** macOS, Windows, Linux now; Android and iOS next (section 4). OS-specific steps go in
  `server/src/platform.ts` / `app/`, not in shared code.

## 3. Roadmap

- [x] Desktop app (Electron 45): local server with the shared recordings API, the Match Recorder / Viewer
      pages, the screen reader as a Python child process, saved teams,
      packaging config for macOS / Windows / Linux; Mac package built and smoke-tested.
- [x] Screen reading on Windows / Linux: Tesseract backend in `sim/tutor/ocr.py`.
- [ ] Packaged builds tried on Windows and Linux (configured, built only on macOS so far), including the
      capture card as a camera there and the Tesseract install hint.
- [ ] A live test with the capture card in the app (camera permission, Record, Auto-record, Streamer Mode's
      second window).
- [ ] Bundle Python (python-build-standalone) so the reader needs nothing installed (today: Python 3.10+;
      the app sets up its own environment with numpy).
- [ ] Windows' own OCR (Windows.Media.Ocr) instead of Tesseract, if it reads the game better.
- [ ] Code signing / notarisation.
- [ ] Mobile (section 4).

## 4. Mobile plan (Android, iOS)

The page is already the whole UI and works at phone width; what changes on a phone is what's behind
`/api/tutor` and where the video comes from:

1. **Shell:** wrap `web/dist` with Capacitor (same React build; `vite.config.ts` already uses relative paths).
2. **API:** the page talks to `/api/tutor/*` through `web/src/lib/api.ts` and a few `fetch`es in
   `MatchScreen.tsx`. On a phone there's no local server: a Capacitor plugin layer answers the same calls
   (recordings in the app's storage; MediaRecorder works in both WebViews).
3. **Capture:** Android: a USB (UVC) capture card is a camera to the WebView on many devices; iOS / iPadOS 17+:
   UVC on iPad (USB-C). Otherwise: import a video (already supported).
4. **Reader:** no Python on a phone. Port `frames.py` + `tracker.py` (pure logic over text lines, about 850
   lines, with the fixtures in `sim/tutor/fixtures` as the check) to TypeScript in `shared/`, and use the
   platform OCR (Apple Vision on iOS, ML Kit on Android) for `ocr.read`. Desktop can then use the same port
   and drop Python.

## 5. Progress Log

_Newest first._

- **2026-12-05: Stream overlay.** `#/overlay` (`pages/OverlayPage.tsx`), a bare transparent page for an OBS Browser Source while Auto-record is detecting matches: the turn (or Team preview / Leads / Game over), the opponent's name, each side's Pokémon in play with their HP bars as read, and how many each side has left; at team preview, both previews. Only what the screen shows, never advice. `GET /api/tutor/overlay` (`overlayOf`) reads the detector's state, which now includes the sides (`sim/tutor/live.py`). The app listens on 3002 when it's free, so the overlay's address stays the same between launches; Match Recorder shows it with a Copy button. Checked the page with a sample state (a live check needs the capture card). Tests `server/test/overlay.test.ts`, `web/test/overlay.test.ts`.
- **2026-12-05: Clips and opponent history.** Match Viewer's "Save a clip": pick the first and last turn and the stretch is cut with a stream copy (fast, the same on every OS; it may start at the keyframe just before) into `Clips/` beside the recordings, named after the turns, never overwriting, with a download link (`POST /api/tutor/recordings/:file/clip`, `GET /api/tutor/clips/:name`; `components/ClipMaker.tsx`). Streamer Mode's covers aren't in recordings, so not in clips. A recording against someone you've recorded before shows "N games vs X · W–L", which filters the list to them (`opponentGames`). Checked on a real recording: a 43 s clip of turns 2–3. Tests `server/test/clips.test.ts`, `web/test/clips-history.test.ts`.
- **2026-12-05: Turn notes and the Review tab.** Under the player in Match Viewer, add a note at the current moment with tags (Misplay, Good read, Check the calc, Key moment); jump to, edit or remove any (`components/TurnNotes.tsx`). Notes are kept in `notes.json` in the recordings folder, by the recording's name without its extension (compressing keeps them, a rename moves them, a delete drops them; `GET /api/tutor/notes`, `GET|PUT /api/tutor/recordings/:file/notes`). The new Review tab (`pages/ReviewPage.tsx`) lists every note, newest first, filtered by tag or words, each linking to its recording at that moment (`#/tools/viewer?file=…&t=…`). Tests `server/test/notes.test.ts`, `web/test/notes.test.ts`.
- **2026-12-05: First public release.** Match Recorder (Record, Auto-record from team preview to the
  result with turn markers, Streamer Mode), Match Viewer (playback with turn markers, the turn log, search,
  favourites, compress, import a video), the screen reader (Apple Vision on macOS, Tesseract on Windows /
  Linux; team preview read from icons, typing badges and gender), Your teams (several saved, matched to each
  recording, a mismatch called out), View Opponent's Team (their team as the recording showed it, and
  natures and stat points worked back from Speed order and damage against your team), a language menu.
