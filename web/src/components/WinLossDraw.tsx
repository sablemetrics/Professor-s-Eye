import { addToTally, resetTally, useTally } from '../lib/tally';

const KINDS = [
  { key: 'won', letter: 'W', one: 'win', colour: 'text-green' },
  { key: 'lost', letter: 'L', one: 'loss', colour: 'text-red' },
  { key: 'draw', letter: 'D', one: 'draw', colour: 'text-amber-500' },
] as const;
const BUTTON = 'min-w-6 rounded px-1.5 py-0.5 text-ink-2 hover:bg-line hover:text-ink disabled:opacity-30';

/** Win-Loss-Draw in the header: counts auto-recorded matches; − and + correct it. */
export function WinLossDraw() {
  const t = useTally();
  return (
    <div
      role="group"
      aria-label="Win-Loss-Draw counter"
      title="Counts the matches Auto-record records. Use − and + to correct it."
      className="flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-1 py-0.5 text-sm"
    >
      {KINDS.map(({ key, letter, one, colour }) => (
        <span key={key} className="flex items-center">
          <button type="button" className={BUTTON} aria-label={`Take away a ${one}`} disabled={!t[key]} onClick={() => addToTally(key, -1)}>
            −
          </button>
          <b className={`tabular-nums ${colour}`}>
            {letter} {t[key]}
          </b>
          <button type="button" className={BUTTON} aria-label={`Add a ${one}`} onClick={() => addToTally(key)}>
            +
          </button>
        </span>
      ))}
      <button type="button" className={`${BUTTON} text-xs`} disabled={!t.won && !t.lost && !t.draw} onClick={resetTally}>
        Reset
      </button>
    </div>
  );
}
