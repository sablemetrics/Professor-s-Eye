import { useState } from 'react';
import type { TutorRecording, TutorStatus } from '@sablemetrics/shared';

/**
 * Recording categories ("Tournament XYZ"): the server keeps them in categories.json in the save folder
 * (server/src/routes/tutor.ts). A recording in none of them is in Default (null).
 */
export interface RecordingCategories {
  names: string[];
  /** Where new Switch-screen recordings go. */
  current: string | null;
}
export type CategorizedRecording = TutorRecording & { category?: string | null };
export type RecorderStatus = Omit<TutorStatus, 'recordings'> & { recordings: CategorizedRecording[]; categories?: RecordingCategories };

export const DEFAULT_CATEGORY = 'Default';
// Menu values that aren't a category: names are trimmed, so none starts with a space.
export const EVERY = ' every';
const NEW = ' new';
const SMALL = 'rounded-lg border border-line bg-surface-2 px-2 py-1 text-sm text-ink-2';

/** A category's name being typed: Enter or the button saves it, Esc cancels. */
export function CategoryName({ initial = '', button, onSave, onCancel }: { initial?: string; button: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <input
        autoFocus
        className={`${SMALL} w-44`}
        maxLength={60}
        placeholder="Tournament XYZ"
        aria-label="Category name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className={SMALL} disabled={!name.trim()}>
        {button}
      </button>
      <button type="button" className={SMALL} onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

/** Pick a category, or type a new one. With `every`, "All categories" too (a filter: nothing new to add there). */
export function CategoryPicker({ label, names, value, every = false, onPick }: { label: string; names: string[]; value: string | null; every?: boolean; onPick: (name: string | null) => void }) {
  const [adding, setAdding] = useState(false);
  if (adding)
    return (
      <CategoryName
        button="Add"
        onCancel={() => setAdding(false)}
        onSave={(name) => {
          setAdding(false);
          onPick(name);
        }}
      />
    );
  return (
    <select
      className={`${SMALL} max-w-48`}
      aria-label={label}
      title={label}
      value={value ?? ''}
      onChange={(e) => (e.target.value === NEW ? setAdding(true) : onPick(e.target.value || null))}
    >
      {every && <option value={EVERY}>All categories</option>}
      <option value="">{DEFAULT_CATEGORY}</option>
      {names.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
      {!every && <option value={NEW}>New category…</option>}
    </select>
  );
}
