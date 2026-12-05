/**
 * Switch Live Tutor (Learn › Live Tutor): the `sim tutor` sidecar reading Pokémon Champions from the
 * capture card, for practice and casual play only (never ranked or official play). The server runs
 * `sim tutor live` (only with the practice / casual opt-in) and `sim tutor log` (reviewing your own
 * recordings), and relays the live state.
 */

/**
 * Where the live tutor reads frames from: the Live Tutor screen in the app (the page shows the
 * capture card and posts frames to the tutor, so only one program uses the card), the capture card
 * directly, or one of your recordings.
 */
export type TutorSource = { kind: 'screen' } | { kind: 'card' } | { kind: 'recording'; file: string };

/** POST /api/tutor/live body. `practiceOnly` must be true to start. */
export interface TutorLiveRequest {
  on: boolean;
  practiceOnly?: boolean;
  /** Your team in Sablemetrics: BillBot's pick for your actives. */
  /** A tournament team id, or a Team Builder team sent from the browser. */
  team?: TeamRef;
  /** Format id for the meta data (default: the newest). */
  format?: number;
  source?: TutorSource;
}

export interface TutorLive {
  startedAt: string;
  team: number | null;
  format: number | null;
  source: TutorSource;
  /** Tail of the tutor's output (errors such as "no capture device"). */
  output: string;
}

/** A recording in Professor's Eye's replays folder (ProfessorsEye/Replays in the shared save folder) and whether it has a turn log / BillBot review yet. */
export interface TutorRecording {
  file: string;
  size: number;
  modifiedAt: string;
  hasLog: boolean;
  reviewed: boolean;
  /** Starred by you (kept in favorites.json in the save folder); listed first. */
  favorite: boolean;
  /** From its turn log: their trainer name, the result, and the Pokémon seen (for search). */
  opponent?: string | null;
  result?: string | null;
  pokemon?: string[];
  /** Already compressed (HEVC); otherwise it can be. */
  compressed?: boolean;
}

export interface TutorReviewJob {
  file: string;
  startedAt: string;
  finishedAt: string | null;
  ok: boolean | null;
  output: string;
  /** How far it has got: seconds of the recording read of its length (from the reader's "progress" lines), and
   * the step ('read': reading the video, 'review': BillBot reviewing the moves). */
  progress?: { done: number; total: number; stage: 'read' | 'review' } | null;
}

/** GET /api/tutor */
/** A recording being made from the Switch screen in the browser, or a video being imported
 * (uploaded in chunks as it goes). */
export interface TutorUpload {
  file: string;
  startedAt: string;
  bytes: number;
  /** record: from the Switch screen (auto: started by the Auto Match Recorder); import: a file. */
  kind: 'record' | 'import';
  auto?: boolean;
}

/** The Auto Match Recorder's detector (`sim tutor watch`): records only, no advice. */
export interface TutorWatch {
  startedAt: string;
  output: string;
}

/** GET /api/tutor/watch/state: what the detector sees. Times are wall-clock seconds. */
/** A team read from Pokémon Champions' Box screen (sim/tutor/box.py), as far as the player has scrolled. */
export interface TutorBoxTeam {
  team: string | null;
  /** Goes up whenever what's read changes (a new slot shown, an edit). */
  version: number;
  slots: {
    name: string;
    nickname: string | null;
    species: string | null;
    item: string | null;
    ability: string | null;
    nature: string | null;
    sp: Record<string, number | null> | null;
    moves: string[];
    /** Its whole build has been shown. */
    complete: boolean;
  }[];
  complete: number;
  /** A Showdown paste of what's known. */
  paste: string;
  /** Where it was saved (the server adds this): the paste file, and the Team Builder team in Sablemetrics. */
  saved?: { file: string; team?: string | null } | null;
}

export interface TutorWatchState {
  phase: 'idle' | 'preview' | 'battle' | 'ended';
  turn: number;
  result: string | null;
  started_t: number | null;
  ended_t: number | null;
  /** The match is over and its end screens have passed (the fade to black / rewards): stop recording. */
  done?: boolean;
  opponent?: string | null;
  /** The Box screen's team, once the Box has been on screen. */
  box?: TutorBoxTeam | null;
}

/**
 * Recording quality, from Best quality (0) to Most compressed (4): the bitrate the Switch screen is recorded at
 * and the HEVC bitrate it's compressed to when it stops. Standard (2) is the default: ~2 Mbit/s, the screen text still
 * reads for analysis. Lower steps save space; past Standard, small text (the turn log's source) may blur.
 */
export const RECORDING_QUALITIES = [
  { label: 'Best quality', recordBps: 16_000_000, kbps: 12_000 },
  { label: 'High', recordBps: 10_000_000, kbps: 6_000 },
  { label: 'Standard', recordBps: 5_000_000, kbps: 2_000 },
  { label: 'Smaller', recordBps: 5_000_000, kbps: 1_200 },
  { label: 'Most compressed', recordBps: 5_000_000, kbps: 700 },
] as const;
export const DEFAULT_RECORDING_QUALITY = 2;
/** A quality step by index (Standard when it's out of range). */
export const recordingQuality = (i: number) => RECORDING_QUALITIES[i] ?? RECORDING_QUALITIES[DEFAULT_RECORDING_QUALITY];
/** Roughly how many MB a minute of compressed recording takes (video + 128 kbit/s audio). */
export const mbPerMinute = (kbps: number) => Math.round(((kbps + 128) * 60) / 8 / 1000);

export interface TutorStatus {
  python: boolean;
  live: TutorLive | null;
  review: TutorReviewJob | null;
  recordings: TutorRecording[];
  /** The Switch-screen recording in progress, if any. */
  recording: TutorUpload | null;
  watch: TutorWatch | null;
  /** Recordings being compressed now (or queued). */
  compressing: string[];
  /** Where recordings are saved (Set save location). */
  saveDir: string;
  /** Recording quality: an index into RECORDING_QUALITIES (saved in the recorder settings). */
  quality: number;
}

// ── The tracked battle (sim/tutor/tracker.py snapshot) and advice (advice.py) ──

export interface TutorEvent {
  type: string;
  actor?: string;
  move?: string;
  foe?: boolean;
  [k: string]: unknown;
}

export interface TutorMon {
  moves: string[];
  hp: number | null;
  mega: boolean | string;
}

export interface TutorSide {
  active: string[];
  fainted: string[];
  seen: Record<string, TutorMon>;
}

export interface TutorBattle {
  turn: number;
  sides: { you: TutorSide; foe: TutorSide };
  field: {
    weather: string | null;
    /** Who set the weather and how (an ability popup or a move just before it). */
    weather_by?: { actor: string; foe: boolean; how: string | null } | null;
    terrain: string | null;
    trick_room: number;
    tailwind: { you: number; foe: number };
  };
  result: string | null;
  prompt: { actor: string | null; options: string[] } | null;
  /** Their trainer name and yours (team preview / the result line). */
  opponent?: string | null;
  trainer?: string | null;
  /** Each turn's events and when it started ("t": seconds into the video in a saved log). */
  /** `hp`: each Pokémon's HP % at the start of the turn ("you:Rillaboom" → 86.1), from the command screen. */
  log: { turn: number; events: TutorEvent[]; t?: number | null; hp?: Record<string, number> }[];
  /** Team preview: the six on each side (theirs read from the screen or entered by hand; a row read from its icon is
   * settled by the Pokémon that came out in battle). */
  preview: { you: string[]; foe: string[] };
  /** Their six as read from the icons: each row's options, likeliest first ([name, species]). */
  preview_options?: [string, string][][];
  /** When team preview first showed (seconds into the video): the replay's Team Preview bookmark. */
  preview_t?: number | null;
  started_t?: number | null;
}

export interface TutorShare {
  name: string;
  share: number;
}

export interface TutorAdvice {
  foes: {
    name: string;
    hp: number | null;
    shown: string[];
    likely: { move: TutorShare[]; item: TutorShare[]; ability: TutorShare[] } | null;
  }[];
  speed_order: { side: 'you' | 'foe'; name: string; base: number }[];
  notes: string[];
}

export interface TutorPick {
  pokemon: string | null;
  chosen: string;
  options: { move: string; p: number }[];
}

export interface TutorBillBot {
  /** Its value estimate of the position (null at team preview). */
  value: number | null;
  searched: boolean;
  slots: TutorPick[];
  /** At team preview: the two it would lead with and the two in the back. */
  preview?: { leads: string[]; back: string[] };
}

/** GET /api/tutor/state: the live tutor's current view (null fields while it isn't running). */
export interface TutorLiveState {
  state: TutorBattle;
  advice: TutorAdvice;
  billbot: TutorBillBot | null;
  log: string;
}

/** One turn of BillBot's post-game review. */
export interface TutorReviewTurn {
  turn: number;
  value: number;
  turning_point?: boolean;
  slots: (TutorPick & { you: string | null; agree: boolean })[];
}

/** GET /api/tutor/recordings/:file/log: the saved turn log (+ review when made with a team). */
/** What the order of actions said about Speed (fastest first): entry abilities, switches, Megas, moves. */
export interface TutorSpeedClue {
  turn: number;
  how: string;
  /** Fastest first; what = the ability or move behind the clue ("Psychic Surge", "Trick Room", "switched out"). */
  order: { actor: string; foe: boolean; what?: string }[];
  /** Taken under Tailwind (these sides'): compares Speed after Tailwind. */
  tailwind?: ('you' | 'foe')[];
  /** Under Trick Room (already flipped back to fastest first). */
  trick_room?: boolean;
}

export interface TutorGameLog extends TutorBattle {
  review?: TutorReviewTurn[];
  speed?: TutorSpeedClue[];
}

/** A team for a tool that plays it: a tournament team id, or a Team Builder team sent from the browser. */
export interface TeamPayload {
  name: string;
  slots: import('./types').TeamSlot[];
}
export type TeamRef = number | TeamPayload;
