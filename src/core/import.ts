import { fileNames, isInside, newNames, pathKey } from "./filename.ts";
import { chooseNote, isValidId, readIdentity, type Choice, type FoundNote } from "./identity.ts";
import { merge, writtenTitle, type MergeResult } from "./merge.ts";
import {
  cannotWriteText,
  cutNoteText,
  damagedText,
  firstLine,
  keptText,
  PROBLEM_TEXT,
  REFUSAL_TEXT,
  reportDetails,
  reportLines,
  TEXT,
  type Detail,
  type Report,
} from "./messages.ts";
import { MeetingError, SourceError, type Meeting, type MeetingHeader, type MeetingSource, type StatePort, type VaultPort } from "./ports.ts";
import { newNote } from "./render.ts";
import { saveState, withFolder } from "./state.ts";
import { ZONES, type Zone } from "./zones.ts";

const SCAN_BATCH = 50;
const EDITOR_RETRIES = 3;
const EDITOR_WAIT = 1000;

export interface Progress {
  update(done: number): void;
  hide(): void;
}

export interface ImportUi {
  inform(text: string): void;
  /** Lasting notice: the import could not start, or it ended early. */
  fail(lines: string[], details: Detail[]): void;
  /** Gives a folder that passed the check, or null when the person cancels. */
  askFolder(suggestion: string): Promise<string | null>;
  progress(total: number, stop: () => void): Progress;
  result(lines: string[], details: Detail[]): void;
}

export interface ImportEnv {
  isMac: boolean;
  /** Checks that Soufflé is there. The server starts with the first request. */
  openSource(signal: AbortSignal): MeetingSource;
  layoutReady(): Promise<void>;
  vault: VaultPort;
  state: StatePort;
  ui: ImportUi;
  wait(milliseconds: number): Promise<void>;
  timeZone(): string;
  /** Receives the name of the error only: its message may hold a path or a title. */
  logError(step: string, name: string): void;
}

class WriteError extends Error {
  override name = "WriteError";
  /** The note that may be cut, if there is one. */
  readonly path: string | null;

  constructor(path: string | null = null) {
    super();
    this.path = path;
  }
}

/** The first free name among Meetings, Meetings 2, Meetings 3 and so on. */
export async function suggestFolder(vault: VaultPort): Promise<string> {
  let suggestion = "Meetings";
  for (let number = 2; await vault.exists(suggestion); number++) suggestion = `Meetings ${number}`;
  return suggestion;
}

/** Runs one import at a time. */
export class Importer {
  readonly #env: ImportEnv;
  #run: ImportRun | null = null;
  #unloaded = false;

  constructor(env: ImportEnv) {
    this.#env = env;
  }

  async start(): Promise<void> {
    if (this.#unloaded) return;
    if (this.#run) {
      this.#env.ui.inform(TEXT.alreadyRunning);
      return;
    }
    this.#run = new ImportRun(this.#env);
    try {
      await this.#run.execute();
    } finally {
      this.#run = null;
    }
  }

  /** No write starts after this call. */
  unload(): void {
    this.#unloaded = true;
    this.#run?.abandon();
  }

  forgetDeletions(): void {
    const { state, ui } = this.#env;
    if (this.#run) {
      ui.inform(TEXT.tryLater);
      return;
    }
    try {
      saveState(state, { ...state.load(), filed: [] });
      ui.inform(TEXT.deletionsForgotten);
    } catch {
      ui.inform(TEXT.stateNotSaved);
    }
  }
}

class ImportRun {
  readonly #env: ImportEnv;
  readonly #abort = new AbortController();
  readonly #report: Report = {
    stopped: false,
    created: 0,
    updated: 0,
    unchanged: 0,
    leftOut: 0,
    leftAlone: 0,
    kept: [],
    attention: [],
    unread: [],
    failed: [],
    listComplete: true,
    stateSaved: true,
  };
  readonly #notes = new Map<string, FoundNote[]>();
  readonly #filed = new Set<string>();
  readonly #taken = new Set<string>();
  #folder = "";
  #mac = "";
  #stopRequested = false;
  #progress: Progress | null = null;
  #step = "start";

  constructor(env: ImportEnv) {
    this.#env = env;
  }

  abandon(): void {
    this.#stopRequested = true;
    this.#progress?.hide();
    this.#abort.abort();
  }

  async execute(): Promise<void> {
    let stateIsKnown = false;
    let source: MeetingSource | null = null;
    let failure: unknown = null;
    let empty = false;
    try {
      if (!this.#env.isMac) throw new SourceError("notMac");
      source = this.#env.openSource(this.#abort.signal);
      this.#step = "layout";
      await this.#env.layoutReady();
      this.#step = "folder";
      if (!(await this.#prepareState())) return;
      stateIsKnown = true;
      this.#step = "list";
      const { meetings, complete } = await source.list();
      this.#report.listComplete = complete;
      const finished = meetings.filter((meeting) => !meeting.ongoing);
      empty = finished.length === 0;
      if (!empty) await this.#importAll(finished, source);
    } catch (error) {
      failure = error;
    } finally {
      this.#progress?.hide();
      await source?.close();
      if (stateIsKnown) this.#saveState();
    }
    if (this.#abort.signal.aborted) return;
    this.#show(failure, empty);
  }

  /** False when there is nothing to do: the person cancelled, or the choice could not be saved. */
  async #prepareState(): Promise<boolean> {
    const { state, ui } = this.#env;
    let current = state.load();
    if (current.folder === null) {
      if (this.#stopRequested) return false;
      const folder = await ui.askFolder(await suggestFolder(this.#env.vault));
      if (folder === null || this.#stopRequested) return false;
      current = withFolder(state.load(), folder);
      try {
        saveState(state, current);
      } catch {
        ui.fail([TEXT.stateNotSaved], []);
        return false;
      }
    }
    const { folder, mac } = withFolder(current, current.folder ?? "");
    this.#folder = folder;
    this.#mac = mac;
    for (const id of current.filed) this.#filed.add(id);
    for (const id of current.taken) this.#taken.add(id);
    return true;
  }

  /** The folder may have been changed in the settings since the start: that choice is kept. */
  #saveState(): void {
    try {
      const { state } = this.#env;
      const { folder, mac } = state.load();
      saveState(state, {
        folder: folder ?? this.#folder,
        mac: mac ?? this.#mac,
        filed: [...this.#filed],
        taken: [...this.#taken],
      });
    } catch {
      this.#report.stateSaved = false;
    }
  }

  async #importAll(meetings: MeetingHeader[], source: MeetingSource): Promise<void> {
    this.#progress = this.#env.ui.progress(meetings.length, () => {
      this.#stopRequested = true;
    });
    this.#step = "scan";
    await this.#scan();
    this.#takeOver(meetings);
    this.#step = "import";
    for (const [index, header] of meetings.entries()) {
      if (this.#mustStop()) return;
      this.#progress.update(index + 1);
      await this.#importOne(header, source);
    }
  }

  #mustStop(): boolean {
    if (this.#stopRequested) this.#report.stopped = true;
    return this.#stopRequested;
  }

  async #scan(): Promise<void> {
    const { vault } = this.#env;
    const paths = vault.list();
    for (let start = 0; start < paths.length && !this.#stopRequested; start += SCAN_BATCH) {
      await Promise.all(paths.slice(start, start + SCAN_BATCH).map((path) => this.#scanNote(path)));
    }
  }

  async #scanNote(path: string): Promise<void> {
    let text: string;
    try {
      text = await this.#env.vault.read(path);
    } catch {
      const { vault } = this.#env;
      if ((await vault.exists(path)) || vault.list().includes(path)) {
        this.#report.unread.push({ what: path, reason: TEXT.cannotReadNote });
      }
      return;
    }
    const { ids, macs } = readIdentity(text);
    for (const id of ids) this.#notes.set(id, [...(this.#notes.get(id) ?? []), { path, ids, macs }]);
  }

  #choose(id: string): Choice {
    return chooseNote(id, this.#notes.get(id) ?? [], { folder: this.#folder, mac: this.#mac, taken: this.#taken, filed: this.#filed });
  }

  /**
   * Notes in the folder of this computer are its own, whoever made them. Their former computer is
   * remembered, so that they stay its own when they or the folder setting move. This comes before
   * the first meeting, or the result would depend on the order of the meetings. A note with several
   * ids or computers is a mix of notes, and proves nothing.
   */
  #takeOver(meetings: MeetingHeader[]): void {
    for (const { id } of meetings) {
      const [note, ...others] = (this.#notes.get(id) ?? []).filter(({ path }) => isInside(path, this.#folder));
      if (!note || others.length > 0) continue;
      const [mac, ...otherMacs] = note.macs;
      if (mac === undefined || mac === this.#mac || otherMacs.length > 0 || note.ids.length > 1) continue;
      this.#taken.add(mac);
    }
  }

  async #importOne(header: MeetingHeader, source: MeetingSource): Promise<void> {
    const { id } = header;
    const cannotRead: Detail = { what: header.title.trim() || "Untitled meeting", reason: TEXT.cannotRead };
    if (!isValidId(id)) {
      this.#report.failed.push(cannotRead);
      return;
    }
    const choice = this.#choose(id);
    // A note that could not be read may be the one of this meeting.
    if ((choice.action === "create" || choice.action === "leftOut") && this.#report.unread.length > 0) return;
    switch (choice.action) {
      case "copies":
        this.#report.attention.push(...choice.paths.map((what) => ({ what, reason: TEXT.copies })));
        return;
      case "leftAlone":
        this.#report.leftAlone++;
        return;
      case "leftOut":
        this.#report.leftOut++;
        return;
      case "merge":
        this.#filed.add(id);
    }

    let meeting: Meeting | null;
    try {
      meeting = await source.read(id);
    } catch (error) {
      if (!(error instanceof MeetingError)) throw error;
      this.#report.failed.push(cannotRead);
      return;
    }
    if (meeting === null || meeting.ongoing || this.#mustStop()) return;
    if (choice.action === "merge") await this.#mergeInto(choice.path, meeting);
    else await this.#create(meeting);
  }

  async #create(meeting: Meeting): Promise<void> {
    const { vault } = this.#env;
    const folder = await this.#ensureFolder();
    if (folder === null) return;
    let collisions = 0;
    for (const name of fileNames(meeting, this.#env.timeZone())) {
      const path = `${folder}/${name}`;
      if (await vault.exists(path)) continue;
      if (this.#mustStop()) return;
      const text = newNote(meeting, this.#mac, this.#env.timeZone());
      try {
        await vault.create(path, text);
      } catch {
        // A second failure in a row is not a name taken in between, but a full disk that leaves empty files.
        if (++collisions === 2 || !(await vault.exists(path))) throw new WriteError();
        if (await this.#mayBeCut(path, meeting.id, text)) throw new WriteError(path);
        continue;
      }
      this.#report.created++;
      this.#filed.add(meeting.id);
      this.#notes.set(meeting.id, [{ path, ids: [meeting.id], macs: [this.#mac] }]);
      this.#saveState();
      return;
    }
    this.#report.failed.push({ what: meeting.title.trim() || "Untitled meeting", reason: TEXT.nameTaken });
  }

  /** After a failed creation, another try beside a cut note would give two notes with the same id. */
  async #mayBeCut(path: string, id: string, text: string): Promise<boolean> {
    try {
      const found = await this.#env.vault.read(path);
      return found !== "" && (text.startsWith(found) || readIdentity(found).ids.includes(id));
    } catch {
      return true;
    }
  }

  /** The folder as it is written in the vault. null: the import must stop. */
  async #ensureFolder(): Promise<string | null> {
    const { vault } = this.#env;
    const folder = vault.spelling(this.#folder);
    const parts = folder.split("/");
    for (let count = 1; count <= parts.length; count++) {
      const path = parts.slice(0, count).join("/");
      if (await vault.exists(path)) continue;
      if (this.#mustStop()) return null;
      try {
        await vault.createFolder(path);
      } catch {
        if (!(await vault.exists(path))) throw new WriteError();
      }
    }
    return folder;
  }

  async #mergeInto(found: string, meeting: Meeting): Promise<void> {
    const { vault } = this.#env;
    let path = found;
    let result: MergeResult;
    let written = false;
    try {
      const text = await vault.read(path);
      result = merge(text, meeting);
      let busy = result.text !== text;
      let renamed = false;
      for (let retry = 0; busy; retry++) {
        if (retry > EDITOR_RETRIES) {
          this.#report.attention.push({ what: path, reason: TEXT.beingEdited });
          return;
        }
        if (retry > 0) await this.#env.wait(EDITOR_WAIT);
        if (renamed ? this.#abort.signal.aborted : this.#mustStop()) return;
        busy = this.#isBeingEdited(path, await vault.read(path));
        if (busy) continue;
        path = await this.#followTitle(path, meeting);
        // A renamed note gets its new heading even after Stop: a later import could not tell that the name is not the person's.
        renamed = path !== found;
        if (renamed ? this.#abort.signal.aborted : this.#mustStop()) return;
        await vault.process(path, (current) => {
          written = false;
          if (renamed ? this.#abort.signal.aborted : this.#stopRequested) return null;
          result = merge(current, meeting);
          if (result.text === current) return null;
          busy = this.#isBeingEdited(path, current);
          if (busy) return null;
          written = true;
          return result.text;
        });
      }
    } catch {
      this.#report.failed.push({ what: path, reason: TEXT.cannotUpdate });
      return;
    }
    if (!written && this.#mustStop()) return;
    this.#count(path, result, written);
  }

  #isBeingEdited(path: string, text: string): boolean {
    return this.#env.vault.editorTexts(path).some((shown) => !isSameText(shown, text));
  }

  /**
   * Renames the file after the new title, and returns its path. This comes before the heading is
   * written: the old heading is what proves that the plugin chose the file name.
   */
  async #followTitle(path: string, meeting: Meeting): Promise<string> {
    const { vault } = this.#env;
    const text = await vault.read(path);
    const oldTitle = writtenTitle(text);
    if (oldTitle === null || merge(text, meeting).outcomes?.title !== "updated") return path;
    const start = path.lastIndexOf("/") + 1;
    let tried = false;
    for (const name of newNames(path.slice(start), oldTitle, meeting.title)) {
      tried = true;
      const newPath = path.slice(0, start) + name;
      if (pathKey(newPath) !== pathKey(path) && (await vault.exists(newPath))) continue;
      if (this.#mustStop()) return path;
      try {
        await vault.rename(path, newPath);
        return newPath;
      } catch {
        // The links of other notes are updated after the file has its new name, and that may fail too.
        if (vault.list().includes(newPath) && !vault.list().includes(path)) return newPath;
        break;
      }
    }
    const { attention } = this.#report;
    if (tried && !attention.some(({ what, reason }) => what === path && reason === TEXT.cannotRename)) {
      attention.push({ what: path, reason: TEXT.cannotRename });
    }
    return path;
  }

  #count(path: string, result: MergeResult, written: boolean): void {
    const { attention, kept } = this.#report;
    if (result.refusal !== undefined) {
      attention.push({ what: path, reason: REFUSAL_TEXT[result.refusal] });
      return;
    }
    const zonesWith = (outcome: string): Zone[] => ZONES.filter((zone) => result.outcomes[zone] === outcome);
    attention.push(...zonesWith("damaged").map((zone) => ({ what: path, reason: damagedText(zone) })));
    const keptZones = zonesWith("kept");
    if (keptZones.length > 0) kept.push({ what: path, reason: keptText(keptZones) });
    if (written) this.#report.updated++;
    else this.#report.unchanged++;
  }

  #show(failure: unknown, empty: boolean): void {
    const { ui } = this.#env;
    const report = this.#report;
    if (failure === null) {
      if (empty) ui.fail([TEXT.noMeeting], []);
      else ui.result(reportLines(report), reportDetails(report));
      return;
    }
    const wroteNotes = report.created + report.updated > 0;
    report.stopped = true;
    const lines = [this.#explain(failure)];
    if (wroteNotes) lines.push(firstLine(report));
    if (!report.stateSaved) lines.push(TEXT.stateNotSaved);
    ui.fail(lines, reportDetails(report));
  }

  #explain(failure: unknown): string {
    if (failure instanceof WriteError) return failure.path === null ? cannotWriteText(this.#folder) : cutNoteText(failure.path);
    if (failure instanceof SourceError && failure.problem !== "closed") return PROBLEM_TEXT[failure.problem];
    this.#env.logError(this.#step, failure instanceof Error ? failure.name : typeof failure);
    return TEXT.unexpected;
  }
}

function isSameText(a: string, b: string): boolean {
  const plain = (text: string) => text.replace(/^\u{FEFF}/u, "").replace(/\r\n?/g, "\n");
  return plain(a) === plain(b);
}
