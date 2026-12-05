# Professor's Eye

Desktop app (Electron; macOS, Windows, Linux; Android and iOS planned) that records **Pokémon Champions**
matches from the Switch through a capture card, reads the screen into a turn-by-turn log, and plays the
recordings back.

**[AGENTS.md](AGENTS.md) is the project map. [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) has the plan and the
Progress Log: read it at the start of every session and add an entry (newest first) at the end.**

Key rules:

- **Purpose:** a practice and review tool for your own games, **not a cheating tool**. Professor's Eye records
  and reads the screen for the turn log; it gives no advice during a match.
- **Shared code stays general.** The files listed in `scripts/shared-files.mjs` (`shared/src` and what it
  needs) follow their own conventions and tests; app-specific code goes in its own files (`app/`,
  `server/src/{app,sablemetrics,platform,paths,index}.ts`, `web/src/{App,main}.tsx`, `web/src/components/ToolsTabs.tsx`,
  `sim/{__init__,__main__,db}.py`). OS-specific behaviour goes into the options the shared routes already
  take (`TutorOptions`), never into the shared files.
- Only Pokémon Champions data. Ignore every other Pokémon game. Doubles (official VGC, level 50) is the default.
- **Cross-platform:** anything new must work on macOS, Windows and Linux (paths with `path.join`, no shell
  syntax, each OS's tools in `server/src/platform.ts`), and keep the page usable on a phone (the mobile plan
  in DEVELOPMENT_PLAN.md).
- **Platform-only features are hidden where they can't run.** A feature that needs one OS or one kind of
  hardware (Apple Vision OCR: macOS; NVENC encoding: an NVIDIA GPU) is
  reported by `GET /api/capabilities` (`server/src/platform.ts` decides, by checking what is actually
  there, not only the OS name), and the page shows its controls only when that says so. No greyed-out
  controls, no "Windows only" buttons on a Mac; the rest of the app works the same without it.
- Recordings are the user's own and stay on their computer. Don't commit recordings, frames of them or
  trainer names: fixtures use "Me" / "Rival".
- Follow the instructions in ponytail.md.
- **Mac app:** `Professor's Eye.app` in the project root folder (next to `CLAUDE.md`) is the real app: double-click it, no command line. `npm run mac-app` rebuilds it from the current code (icon: `scripts/mac/icon.svg`); re-run it after any change to the app, since the .app is a snapshot. Its data is in the user data folder that `npm start` uses too.
