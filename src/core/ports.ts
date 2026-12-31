export interface MeetingHeader {
  id: string;
  title: string;
  ongoing: boolean;
}

export interface ActionItem {
  text: string;
  owner: string | null;
}

export interface Meeting {
  id: string;
  title: string;
  /** Start time in milliseconds since the epoch. */
  startedAt: number;
  ongoing: boolean;
  /** Names only. */
  participants: string[];
  /** What the person typed in Soufflé. */
  notes: string;
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  transcript: string;
}

export interface MeetingSource {
  list(): Promise<{ meetings: MeetingHeader[]; complete: boolean }>;
  /** null: the meeting is gone. Throws MeetingError when only this meeting cannot be read. */
  read(id: string): Promise<Meeting | null>;
  close(): Promise<void>;
}

export type SourceProblem =
  | "notMac"
  | "notInstalled"
  | "cannotShare"
  | "noDatabase"
  | "databaseTooNew"
  | "databaseUnreadable"
  | "noAnswer"
  | "badAnswer"
  | "closed";

/** Ends the import. */
export class SourceError extends Error {
  override name = "SourceError";
  readonly problem: SourceProblem;

  constructor(problem: SourceProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** One meeting cannot be read. The import goes on. */
export class MeetingError extends Error {
  override name = "MeetingError";
}

export interface VaultPort {
  /** Paths of all Markdown notes. */
  list(): string[];
  read(path: string): Promise<string>;
  /**
   * Reads the note, gives its text to `change` and writes what it returns, with no change of
   * the file in between. When `change` returns null, nothing is written.
   */
  process(path: string, change: (text: string) => string | null): Promise<void>;
  /** Throws when a file exists at this path. */
  create(path: string, text: string): Promise<void>;
  /** Throws when another file exists at the new path. Links to the note may be updated. */
  rename(path: string, newPath: string): Promise<void>;
  createFolder(path: string): Promise<void>;
  /** Compares without case. */
  exists(path: string): Promise<boolean>;
  /** The same path, with the spelling of the folders that exist already. */
  spelling(path: string): string;
  /** Text of each open editor of this note, saved or not. */
  editorTexts(path: string): string[];
}

export interface State {
  folder: string | null;
  mac: string | null;
  filed: string[];
  /** Ids of other computers, or former ids of this one, whose notes this computer has taken over. */
  taken: string[];
}

export interface StatePort {
  load(): State;
  /** May fail without a word: use saveState, which checks. */
  save(state: State): void;
}
