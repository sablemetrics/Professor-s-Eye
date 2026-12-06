import { useEffect, useState } from 'react';
import { getJson } from '../lib/api';

type Mon = { name: string; hp: number | null };
type Side = { active: Mon[]; seen: number; fainted: number } | null;
/** GET /api/tutor/overlay (server/src/routes/tutor.ts overlayOf). */
export interface OverlayState {
  phase: 'idle' | 'preview' | 'battle' | 'ended';
  turn: number;
  opponent: string | null;
  preview: { you: string[]; foe: string[] };
  you: Side;
  foe: Side;
}

/** How many of a side's four are left: four brought, less the ones that fainted (exported for tests). */
export const leftOf = (s: Side) => (s ? Math.max(0, 4 - s.fainted) : 4);
/** An HP bar's colour, as the game draws it: green over half, yellow over a fifth, red below. */
export const hpColour = (hp: number) => (hp > 50 ? '#4ade80' : hp > 20 ? '#facc15' : '#f87171');

function SideBox({ label, side, align }: { label: string; side: Side; align: 'left' | 'right' }) {
  return (
    <div className={`flex flex-col gap-1 ${align === 'right' ? 'items-end' : 'items-start'}`}>
      <div className="text-sm font-semibold">
        {label} <span className="font-normal opacity-80">· {leftOf(side)} left</span>
      </div>
      {(side?.active ?? []).map((m) => (
        <div key={m.name} className="w-56">
          <div className="flex justify-between text-sm">
            <span>{m.name}</span>
            <span className="tabular-nums">{m.hp == null ? '' : `${Math.round(m.hp)}%`}</span>
          </div>
          {m.hp != null && (
            <div className="h-2 overflow-hidden rounded bg-black/50">
              <div className="h-full rounded" style={{ width: `${Math.max(0, Math.min(100, m.hp))}%`, background: hpColour(m.hp) }} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * The stream overlay (#/overlay): add this page as a Browser Source in OBS (transparent background) while Match
 * Recorder is detecting matches. It shows only what's already on the Switch screen, as the reader saw it: the turn,
 * team preview, each side's Pokémon in play with their HP, and how many are left. It never shows advice or anything
 * hidden.
 */
export function OverlayPage() {
  const [st, setSt] = useState<OverlayState | null>(null);
  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    let live = true;
    const tick = () => getJson<OverlayState>('/api/tutor/overlay').then((s) => live && setSt(s), () => {});
    void tick();
    const id = setInterval(tick, 1000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  if (!st || st.phase === 'idle') return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 p-4 text-white" style={{ textShadow: '0 1px 3px rgba(0,0,0,.9)' }}>
      <div className="flex items-start justify-between gap-6">
        <SideBox label="You" side={st.you} align="left" />
        <div className="rounded-lg bg-black/60 px-3 py-1 text-center">
          <div className="text-lg font-bold tabular-nums">
            {st.phase === 'preview' ? 'Team preview' : st.phase === 'ended' ? 'Game over' : st.turn > 0 ? `Turn ${st.turn}` : 'Leads'}
          </div>
          {st.opponent && <div className="text-xs opacity-80">vs {st.opponent}</div>}
        </div>
        <SideBox label={st.opponent ?? 'Opponent'} side={st.foe} align="right" />
      </div>
      {st.phase === 'preview' && st.preview.foe.length > 0 && (
        <div className="mt-2 flex justify-between gap-6 text-sm">
          <div>{st.preview.you.join(' · ')}</div>
          <div className="text-right">{st.preview.foe.join(' · ')}</div>
        </div>
      )}
    </div>
  );
}
