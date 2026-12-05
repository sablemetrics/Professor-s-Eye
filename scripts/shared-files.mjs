/**
 * The files Professor's Eye shares with Sablemetrics, path for path (the same layout in both repos). Everything
 * here is Sablemetrics' code: edit it in either app and `npm run sync -- push|pull` carries the change
 * across. Professor's Eye's own code (app/, server/src/app.ts, the web shell, sim/__main__.py, docs) isn't
 * listed and never syncs.
 *
 *   dirs   copied whole (recursively; caches and build output skipped)
 *   files  single files: the recording / viewer screens, the recordings API and what they import
 */
export const SHARED = {
  // Since 2026-11-13 the recording tools (Match Recorder, Live Tutor, Match Viewer: sim/tutor, the
  // recordings API, the pages, MatchScreen, turnLog, streamer) live only here: Sablemetrics no longer has
  // them, so they're Professor's Eye's own and not listed. What's shared is Sablemetrics' common code.
  dirs: ['shared/src'],
  files: [
    'shared/package.json',
    'shared/tsconfig.json',
    'tsconfig.base.json',
    'server/src/routes/web.ts',
    'server/src/dataFolder.ts', // the shared save folder every Sablemetrics app runs off
    'server/src/routes/teamFolder.ts', // saved teams as files in the shared Teams/ folder
    'server/src/readOnly.ts', // reading the shared database: formats, the Pokémon index, translated names
    'server/src/regulations.ts',
    'server/src/routes/refs.ts',
    'web/src/lib/teamFolder.ts',
    'web/src/components/ui.tsx',
    'web/src/components/icons.tsx',
    'web/src/lib/api.ts',
    'web/src/lib/localStore.ts',
    'web/src/lib/analysisSettings.ts',
    'web/src/lib/online.ts',
    'web/src/lib/fmt.ts',
    'web/src/lib/format.tsx',
    'web/src/lib/storage.ts',
    'web/src/lib/router.ts',
    'web/src/lib/languages.tsx',
    'web/src/lib/gameNames.ts',
    'web/src/lib/gameNamesProvider.tsx',
    'web/src/lib/dex.ts',
    'web/src/index.css',
  ],
};

/** Never copied, wherever they sit inside a shared folder. */
export const SKIP = new Set(['node_modules', '.DS_Store', '__pycache__', '.build', '.pytest_cache']);
