import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronIcon } from './icons';
import { tr } from '../lib/i18n';

export function Card({
  title,
  subtitle,
  action,
  children,
  className = '',
  collapsed,
  onToggleCollapsed,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  return (
    <section className={`bp-enter rounded-xl border border-line bg-surface p-4 ${className}`}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <span
              className="neu-glow size-2 shrink-0 rotate-45 rounded-[2px] bg-accent"
              aria-hidden="true"
            />
            {onToggleCollapsed ? (
              <button
                type="button"
                onClick={onToggleCollapsed}
                aria-expanded={!collapsed}
                title={collapsed ? tr('Expand this section') : tr('Collapse this section')}
                className="flex items-center gap-1.5 rounded-md hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {title}
                <ChevronIcon
                  className={`size-4 shrink-0 text-ink-3 transition-transform ${
                    collapsed ? '' : 'rotate-90'
                  }`}
                />
              </button>
            ) : (
              title
            )}
          </h2>
          {subtitle && <p className="mt-0.5 pl-3 text-xs text-ink-3">{subtitle}</p>}
        </div>
        {action && <div className="min-w-0 max-w-full">{action}</div>}
      </header>
      {!collapsed && children}
    </section>
  );
}

/**
 * Horizontal meter for a share (0..1), scaled to `max` so the leader fills the track.
 * The exact value is always printed next to it, and shown on hover.
 */
export function Meter({ value, max = 1, label }: { value: number; max?: number; label: string }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-track"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={value}
      aria-label={label}
      title={label}
    >
      <div className="bp-grow h-full rounded-full bg-bar" style={{ width: `${width}%` }} />
    </div>
  );
}

/**
 * The processing symbol: a spinning gem-cyan ring, shown wherever something takes a few seconds (the
 * Team Builder's generators and optimizers, the stat optimizers, Auto Tune…). With reduced motion it
 * pulses instead of spinning. Decorative: pair it with text (Processing) or a busy button label.
 */
export function Spinner({
  className = 'size-4',
  inherit = false,
}: {
  className?: string;
  inherit?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      // `inherit`: the surrounding text colour (a button's label), so it shows on a gem-cyan button too.
      className={`inline-block shrink-0 animate-spin ${inherit ? '' : 'text-accent'} motion-reduce:animate-pulse ${className}`}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** "Rating teams…" with the processing symbol: an announced status line for a run that takes a while. */
export function Processing({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`flex items-center gap-2 text-sm text-ink-3 ${className}`}
    >
      <Spinner />
      <span>{children}</span>
    </p>
  );
}

/** A button label that shows the processing symbol while `busy` ("Searching…"), in the label's own colour. */
export function BusyLabel({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center justify-center gap-1.5">
      {busy && <Spinner inherit />}
      {children}
    </span>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label={tr('Loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-8 animate-pulse rounded-md bg-surface-2" />
      ))}
    </div>
  );
}

export function ErrorNote({ error }: { error: Error }) {
  return (
    <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">
      {tr("Couldn't load this:")} {error.message}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-sm text-ink-3">{children}</p>;
}

/** Two-option segmented control. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <ScrollX>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex w-max rounded-lg bg-surface-2 p-0.5 text-xs"
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={`rounded-md px-2.5 py-1 font-medium ${
              value === o.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {tr(o.label)}
          </button>
        ))}
      </div>
    </ScrollX>
  );
}

/** Reverses a list when `reversed` is set; otherwise returns it as-is. */
export const flipList = <T,>(list: T[], reversed: boolean): T[] =>
  reversed ? [...list].reverse() : list;

const DIR_ACTIVE = 'rounded-md px-2.5 py-1 font-medium bg-surface text-ink shadow-sm';
const DIR_IDLE = 'rounded-md px-2.5 py-1 font-medium text-ink-3 hover:text-ink-2';

/**
 * Direction toggle for a sorted list. `reversed=false` keeps the list's natural order
 * (e.g. most-used first / newest first / A→Z); `reversed=true` flips it. The two labels
 * describe each state in the list's own terms (usage, name, date, …).
 */
export function SortDirToggle({
  reversed,
  onReversed,
  naturalLabel,
  flippedLabel,
  label = 'Sort direction',
}: {
  reversed: boolean;
  onReversed: (v: boolean) => void;
  naturalLabel: string;
  flippedLabel: string;
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex shrink-0 rounded-lg bg-surface-2 p-0.5 text-xs"
    >
      <button
        type="button"
        role="radio"
        aria-checked={!reversed}
        onClick={() => onReversed(false)}
        className={reversed ? DIR_IDLE : DIR_ACTIVE}
      >
        {naturalLabel}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={reversed}
        onClick={() => onReversed(true)}
        className={reversed ? DIR_ACTIVE : DIR_IDLE}
      >
        {flippedLabel}
      </button>
    </div>
  );
}

/**
 * A row that scrolls sideways when it's wider than the screen (tab bars, segmented controls): the
 * scrollbar is hidden and arrow buttons show on whichever side has more, and the chosen option
 * (aria-current / aria-checked / aria-selected) is scrolled into view.
 */
export function ScrollX({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () =>
      setEdge({
        left: el.scrollLeft > 2,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
      });
    const on = el.querySelector<HTMLElement>(
      '[aria-current="page"], [aria-checked="true"], [aria-selected="true"]',
    );
    if (on && el.scrollWidth > el.clientWidth)
      el.scrollLeft = Math.max(0, on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2);
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, []);
  const by = (dir: number) =>
    ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.7, behavior: 'smooth' });
  const arrow = 'absolute inset-y-0 z-10 flex w-8 items-center text-accent';
  return (
    <div className={`relative min-w-0 max-w-full ${className}`}>
      <div ref={ref} className="bp-noscrollbar overflow-x-auto">
        {children}
      </div>
      {edge.left && (
        <button
          type="button"
          aria-label={tr('Scroll left')}
          onClick={() => by(-1)}
          className={`${arrow} left-0 justify-start bg-gradient-to-r from-bg from-40% to-transparent pl-0.5`}
        >
          <ArrowGlyph dir="left" />
        </button>
      )}
      {edge.right && (
        <button
          type="button"
          aria-label={tr('Scroll right')}
          onClick={() => by(1)}
          className={`${arrow} right-0 justify-end bg-gradient-to-l from-bg from-40% to-transparent pr-0.5`}
        >
          <ArrowGlyph dir="right" />
        </button>
      )}
    </div>
  );
}

const ArrowGlyph = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg
    viewBox="0 0 24 24"
    className="size-5 drop-shadow-[0_0_4px_var(--glow)]"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
);
