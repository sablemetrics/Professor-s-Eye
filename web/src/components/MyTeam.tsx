import { useState } from 'react';
import { ApiError, invalidateApi, sendJson, useApi } from '../lib/api';
import { dateTime } from '../lib/fmt';
import { Card } from './ui';
import { SUBTLE } from './MatchScreen';

/** One of your imported teams (server opponent.ts). */
export interface MyTeam {
  id: number;
  name: string;
  paste: string;
  species: string[];
  savedAt: string;
}

/**
 * Your teams (Match Viewer): the teams you play, imported as pastes and kept by Professor's Eye. View Opponent's Team
 * picks the one that matches each recording (or the one you choose) and measures their Speed and damage against it.
 */
export function MyTeamsCard() {
  const teams = useApi<MyTeam[]>('/api/my-teams');
  const [editing, setEditing] = useState<MyTeam | 'new' | null>(null);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const changed = () => invalidateApi('/api/my-teams'); // every reader (this card, each opponent's team) reads them again
  const open = (t: MyTeam | 'new') => {
    setEditing(t);
    setName(t === 'new' ? '' : t.name);
    setText(t === 'new' ? '' : t.paste);
    setError(null);
  };
  const save = async () => {
    setError(null);
    try {
      if (editing === 'new') await sendJson('POST', '/api/my-teams', { name, paste: text });
      else if (editing) await sendJson('PUT', `/api/my-teams/${editing.id}`, { name, paste: text });
      setEditing(null);
      changed();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (t: MyTeam) => {
    if (!window.confirm(`Remove “${t.name}”?`)) return;
    await sendJson('DELETE', `/api/my-teams/${t.id}`);
    changed();
  };
  const list = teams.data ?? [];
  return (
    <Card
      title="Your teams"
      subtitle="The teams you play, as pastes (Sablemetrics Team Builder › Export). View Opponent's Team picks the one that matches each recording and measures their Speed and damage against it."
      action={
        !editing && (
          <button type="button" className={SUBTLE} onClick={() => open('new')}>
            Import User Team
          </button>
        )
      }
    >
      {editing ? (
        <div className="space-y-2">
          <input className="input w-full max-w-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Team name" aria-label="Team name" />
          <textarea
            className="input h-48 w-full font-mono text-xs"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'Incineroar @ Sitrus Berry\nAbility: Intimidate\nCareful Nature\nSPs: 32 HP / 2 Atk / 10 Def / 22 SpD\n- Fake Out\n…'}
            aria-label="The team as a paste"
          />
          <div className="flex gap-2">
            <button type="button" className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink disabled:opacity-50" disabled={!text.trim()} onClick={() => void save()}>
              Save team
            </button>
            <button type="button" className={SUBTLE} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
          <p className="text-xs text-ink-3">Include natures and stat points: the calcs need your exact stats.</p>
          {error && (
            <p role="alert" className="text-sm text-red">
              {error}
            </p>
          )}
        </div>
      ) : list.length ? (
        <ul className="space-y-1 text-sm">
          {list.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{t.name}</span>
              <span className="text-ink-2">{t.species.join(' · ')}</span>
              <span className="text-xs text-ink-3">{dateTime(t.savedAt)}</span>
              <button type="button" className="text-xs text-ink-3 hover:text-ink" onClick={() => open(t)}>
                Edit
              </button>
              <button type="button" className="text-xs text-ink-3 hover:text-ink" onClick={() => void remove(t)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-3">No team imported yet.</p>
      )}
    </Card>
  );
}
