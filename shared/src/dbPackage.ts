/**
 * The published Sablemetrics database's layout (the shared database repository, and any folder the apps exchange),
 * one definition for every app: Sablemetrics' "Update from GitHub" and CSV import, the Pokedex app's publish, BillBot's
 * repository import. GitHub's limits are built in:
 *
 *  - no file near GitHub's 50 MB warning / 100 MB limit: a table over PART_BYTES is split into numbered parts at row
 *    boundaries (`teams/part-001.csv`, …), each with the header row
 *  - a manifest (`manifest.json`): every table's files with their row counts and sizes, and the layout's version. An app
 *    reads the files it lists (no guessing names), checks the counts (a half-updated mirror is caught), and refuses a
 *    newer layout with a clear message instead of importing part of it
 *  - `.gitattributes`: LF line endings (no CRLF rewrite of every line) and the files marked as generated
 *  - deterministic: the same data packs to the same bytes, so an unchanged table changes nothing in git
 *
 * A folder without a manifest is read as the older flat layout (`teams.csv` …), so existing exports still import.
 */
export const DB_FORMAT = 'sablemetrics-db';
/** Bump on a change older apps can't read (they then ask for an update instead of misreading it). */
export const DB_FORMAT_VERSION = 1;
/** Largest part, in bytes: well under GitHub's 50 MB warning, small enough that a change rewrites little. */
export const PART_BYTES = 20 * 1024 * 1024;
export const MANIFEST = 'manifest.json';

export interface DbManifest {
  format: typeof DB_FORMAT;
  version: number;
  /** Each table (by its flat file name, "teams.csv") and the files holding it, in order. */
  tables: { table: string; rows: number; files: { path: string; rows: number; bytes: number }[] }[];
  /** Other files that travel with it (licence notices, the README). */
  extras: string[];
}

/** A string's size in UTF-8 bytes (what a file of it weighs). */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4; // a surrogate pair: one 4-byte character
      i++;
    } else n += 3;
  }
  return n;
}

/** A CSV text's records (each with its line ending), split only at line ends outside quotes. */
export function csvLines(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (c === '\n' && !quoted) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** The flat table files (and any extras) as the published layout: parts where needed, the manifest, .gitattributes. */
export function packDatabase(flat: Record<string, string>, partBytes = PART_BYTES): { files: Record<string, string>; manifest: DbManifest } {
  const files: Record<string, string> = {};
  const manifest: DbManifest = { format: DB_FORMAT, version: DB_FORMAT_VERSION, tables: [], extras: [] };
  for (const [name, text] of Object.entries(flat)) {
    if (!name.endsWith('.csv')) {
      files[name] = text;
      manifest.extras.push(name);
      continue;
    }
    const lines = csvLines(text.endsWith('\n') || !text ? text : `${text}\n`);
    const header = lines[0] ?? '';
    const rows = lines.slice(1);
    if (utf8Bytes(text) <= partBytes) {
      files[name] = text;
      manifest.tables.push({ table: name, rows: rows.length, files: [{ path: name, rows: rows.length, bytes: utf8Bytes(text) }] });
      continue;
    }
    const dir = name.replace(/\.csv$/, '');
    const parts: DbManifest['tables'][number]['files'] = [];
    let cur: string[] = [];
    let size = utf8Bytes(header);
    const flush = () => {
      const path = `${dir}/part-${String(parts.length + 1).padStart(3, '0')}.csv`;
      const body = header + cur.join('');
      files[path] = body;
      parts.push({ path, rows: cur.length, bytes: utf8Bytes(body) });
      cur = [];
      size = utf8Bytes(header);
    };
    for (const r of rows) {
      const b = utf8Bytes(r);
      if (cur.length && size + b > partBytes) flush();
      cur.push(r);
      size += b;
    }
    if (cur.length || !parts.length) flush();
    manifest.tables.push({ table: name, rows: rows.length, files: parts });
  }
  files['.gitattributes'] = '* text=auto eol=lf\n*.csv linguist-generated=true\nmanifest.json linguist-generated=true\n';
  files[MANIFEST] = `${JSON.stringify(manifest, null, 1)}\n`;
  return { files, manifest };
}

export class DbPackageError extends Error {}

/** A manifest's text, checked: a newer layout than this app reads is refused with a clear message. */
export function readManifest(text: string): DbManifest {
  let m: DbManifest;
  try {
    m = JSON.parse(text) as DbManifest;
  } catch {
    throw new DbPackageError('The database manifest is not valid JSON.');
  }
  if (m.format !== DB_FORMAT || !Array.isArray(m.tables)) throw new DbPackageError('This is not a Sablemetrics database.');
  if (m.version > DB_FORMAT_VERSION) throw new DbPackageError(`This database uses a newer layout (version ${m.version}): update the app to read it.`);
  return m;
}

/** Every path a manifest lists (what to fetch). */
export const manifestPaths = (m: DbManifest): string[] => [...m.tables.flatMap((t) => t.files.map((f) => f.path)), ...m.extras];

/**
 * The published layout back to flat table files (`teams.csv` → its text). Parts are joined (each part's header dropped
 * but the first) and every count is checked against the manifest: a mirror caught mid-update fails instead of importing
 * part of a table. Without a manifest, the files are taken as the flat layout.
 */
export function unpackDatabase(files: Record<string, string>): Record<string, string> {
  const text = files[MANIFEST];
  if (text === undefined) return Object.fromEntries(Object.entries(files).filter(([n]) => !n.includes('/')));
  const m = readManifest(text);
  const out: Record<string, string> = {};
  for (const t of m.tables) {
    let joined = '';
    for (const [i, f] of t.files.entries()) {
      const body = files[f.path];
      if (body === undefined) throw new DbPackageError(`Missing ${f.path} (the database may be mid-update: try again in a few minutes).`);
      const lines = csvLines(body);
      if (lines.length - 1 !== f.rows) throw new DbPackageError(`${f.path} has ${lines.length - 1} rows, the manifest says ${f.rows} (the database may be mid-update: try again in a few minutes).`);
      joined += i === 0 ? body : lines.slice(1).join('');
    }
    out[t.table] = joined;
  }
  for (const e of m.extras) if (files[e] !== undefined) out[e] = files[e]!;
  return out;
}
