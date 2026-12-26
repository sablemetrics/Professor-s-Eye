import { href } from '../lib/router';
import { useT } from '../lib/i18n';

/**
 * Professor's Eye's tabs. Sablemetrics has a ToolsTabs of its own (its whole Tools section); this one has the
 * same name, props and keys for the recording tools, so the shared pages (MatchRecorderPage,
 * MatchViewerPage) import it unchanged. Not shared: see scripts/shared-files.mjs.
 */
export type ToolKey = 'recorder' | 'viewer' | 'teams' | 'review' | 'results' | 'settings';

export const TOOLS: { key: ToolKey; path: string; label: string }[] = [
  { key: 'recorder', path: '/tools/recorder', label: 'Match Recorder' },
  { key: 'viewer', path: '/tools/viewer', label: 'Match Viewer' },
  { key: 'teams', path: '/tools/teams', label: 'Teams' },
  { key: 'review', path: '/tools/review', label: 'Review' },
  { key: 'results', path: '/tools/results', label: 'Results Log' },
  { key: 'settings', path: '/tools/settings', label: 'Settings' },
];

export function ToolsTabs({ active }: { active?: ToolKey }) {
  const t = useT();
  return (
    <nav aria-label="Professor's Eye" className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-surface-2 p-0.5">
      {TOOLS.map((tab) => (
        <a
          key={tab.key}
          href={href(tab.path)}
          aria-current={active === tab.key ? 'page' : undefined}
          className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${
            active === tab.key ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2'
          }`}
        >
          {t(tab.label)}
        </a>
      ))}
    </nav>
  );
}
