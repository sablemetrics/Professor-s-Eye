import { useEffect, useState } from 'react';
import { ApiError, invalidateApi, sendJson, useApi } from '../lib/api';
import { dateTime } from '../lib/fmt';
import { ToolsTabs } from '../components/ToolsTabs';
import { Card, Empty, Skeleton } from '../components/ui';
import { SUBTLE } from '../components/MatchScreen';
import { TeamDetails, type MyTeam } from '../components/MyTeam';
import { useT } from '../lib/i18n';

/**
 * Teams: the teams Professor's Eye has (the shared Teams/ folder: the ones Auto-record read from Pokémon Champions, and
 * any from Sablemetrics). Pick one to see it whole; rename it, fix a misread in its paste, or remove it. Building teams
 * is Sablemetrics' job: none of its Team Builder is here.
 */
export function TeamsPage() {
  const t = useT();
  const teams = useApi<MyTeam[]>('/api/my-teams');
  useEffect(() => invalidateApi('/api/my-teams'), []); // fresh on each visit: Sablemetrics may have changed the folder
  const list = [...(teams.data ?? [])].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const [picked, setPicked] = useState<number | null>(null);
  const team = list.find((x) => x.id === picked) ?? list[0] ?? null;
  const [editing, setEditing] = useState<'name' | 'paste' | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const open = (what: 'name' | 'paste') => {
    if (!team) return;
    setEditing(what);
    setText(what === 'name' ? team.name : team.paste);
    setError(null);
  };
  const save = async () => {
    if (!team || !editing) return;
    setError(null);
    try {
      await sendJson('PUT', `/api/my-teams/${team.id}`, editing === 'name' ? { name: text } : { paste: text });
      setEditing(null);
      invalidateApi('/api/my-teams');
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async () => {
    if (!team || !window.confirm(`Remove “${team.name}”? Its file in the Teams folder is deleted.`)) return;
    await sendJson('DELETE', `/api/my-teams/${team.id}`);
    setPicked(null);
    invalidateApi('/api/my-teams');
  };

  return (
    <div className="space-y-4">
      <ToolsTabs active="teams" />
      <div>
        <h1 className="text-xl font-bold tracking-tight md:text-2xl">{t('Teams')}</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-3">
          The teams Professor&apos;s Eye has. With <b>Auto-record matches</b> on, opening a team in your Box or a team&apos;s
          summary in Pokémon Champions saves it here under its name (reading it again updates it). Match Viewer shows which
          of these each recorded match was played with.
        </p>
      </div>
      <Card
        title={
          list.length ? (
            <select
              className="rounded-lg border border-line bg-surface-2 px-2 py-1 text-base font-semibold"
              aria-label="Team"
              value={team?.id ?? ''}
              onChange={(e) => {
                setPicked(Number(e.target.value));
                setEditing(null);
              }}
            >
              {list.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : (
            'Your teams'
          )
        }
        subtitle={team && `${team.species.length} Pokémon${team.savedAt ? ` · saved ${dateTime(team.savedAt)}` : ''}`}
        action={
          team &&
          !editing && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={SUBTLE} onClick={() => open('name')}>
                Rename
              </button>
              <button type="button" className={SUBTLE} onClick={() => open('paste')}>
                Edit paste
              </button>
              <button type="button" className={SUBTLE} onClick={() => void remove()}>
                Remove
              </button>
            </div>
          )
        }
      >
        {teams.data === undefined && !teams.error ? (
          <Skeleton rows={3} />
        ) : !team ? (
          <Empty>No teams yet: turn on Auto-record matches in Match Recorder and open a team in Pokémon Champions.</Empty>
        ) : editing ? (
          <div className="space-y-2">
            {editing === 'name' ? (
              <input className="input w-full max-w-sm" value={text} onChange={(e) => setText(e.target.value)} aria-label="Team name" />
            ) : (
              <textarea className="input h-64 w-full font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} aria-label="The team as a paste" />
            )}
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
                disabled={!text.trim()}
                onClick={() => void save()}
              >
                Save
              </button>
              <button type="button" className={SUBTLE} onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-red">
                {error}
              </p>
            )}
          </div>
        ) : (
          <TeamDetails team={team} />
        )}
      </Card>
    </div>
  );
}
