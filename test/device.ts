import { Importer, type ImportEnv } from "../src/core/import.ts";
import { detailText, type Detail } from "../src/core/messages.ts";
import { MeetingError, SourceError, type Meeting, type MeetingSource, type SourceProblem, type State, type VaultPort } from "../src/core/ports.ts";
import { parseState } from "../src/core/state.ts";

export const PARIS = "Europe/Paris";

export function aMeeting(id: string, change: Partial<Meeting> = {}): Meeting {
  return {
    id,
    title: `Meeting ${id}`,
    startedAt: Date.parse("2026-12-30T13:05:00Z"),
    ongoing: false,
    participants: ["Alice"],
    notes: "Typed note",
    summary: "Short summary",
    decisions: ["Decide"],
    actionItems: [{ text: "Act", owner: "Alice" }],
    transcript: "Me: Hello",
    ...change,
  };
}

/** Soufflé on one Mac. */
export class MemorySource implements MeetingSource {
  meetings: Meeting[];
  complete = true;
  listProblem: SourceProblem | null = null;
  /** Called before each read. It may change the meetings, or throw. */
  beforeRead: (id: string) => void = () => undefined;
  reads: string[] = [];
  closed = 0;

  constructor(meetings: Meeting[]) {
    this.meetings = meetings;
  }

  async list() {
    await Promise.resolve();
    if (this.listProblem) throw new SourceError(this.listProblem);
    return { meetings: this.meetings.map(({ id, title, ongoing }) => ({ id, title, ongoing })), complete: this.complete };
  }

  async read(id: string) {
    await Promise.resolve();
    this.reads.push(id);
    this.beforeRead(id);
    return this.meetings.find((meeting) => meeting.id === id) ?? null;
  }

  async close() {
    await Promise.resolve();
    this.closed++;
  }

  change(id: string, change: Partial<Meeting>): void {
    this.meetings = this.meetings.map((meeting) => (meeting.id === id ? { ...meeting, ...change } : meeting));
  }
}

export const failRead = (id: string) => (read: string) => {
  if (read === id) throw new MeetingError();
};

/** One Mac: its own Soufflé, its own state, and a vault that may be shared. */
export class Device {
  readonly source: MemorySource;
  readonly vault: VaultPort;
  readonly env: ImportEnv;
  readonly importer: Importer;
  /** What local storage holds, as JSON. */
  storage: string | null = null;
  /** Answer to the folder dialog. */
  answer: string | null | (() => Promise<string | null>);
  suggestions: string[] = [];
  /** All that was shown, one entry per notice. */
  shown: string[] = [];
  details: string[] = [];
  progressed: string[] = [];
  waits = 0;
  logged: string[] = [];
  timeZone = PARIS;
  stop: () => void = () => undefined;
  onProgress: (done: number) => void = () => undefined;
  onWait: () => void = () => undefined;
  onSave: () => void = () => undefined;
  /** Local storage without free space: like Obsidian, it drops what is saved and says nothing. */
  full = false;

  constructor(vault: VaultPort, meetings: Meeting[], answer: Device["answer"] = "Meetings") {
    this.vault = vault;
    this.source = new MemorySource(meetings);
    this.answer = answer;
    const show = (lines: string[], details: Detail[]) => {
      this.shown.push(lines.join("\n"));
      this.details = details.map(detailText);
    };
    this.env = {
      isMac: true,
      openSource: () => this.source,
      layoutReady: () => Promise.resolve(),
      vault,
      state: {
        load: () => this.state,
        save: (state) => {
          this.onSave();
          if (!this.full) this.storage = JSON.stringify(state);
        },
      },
      ui: {
        inform: (text) => void this.shown.push(text),
        fail: show,
        result: show,
        askFolder: (suggestion) => {
          this.suggestions.push(suggestion);
          return typeof this.answer === "function" ? this.answer() : Promise.resolve(this.answer);
        },
        progress: (total, stop) => {
          this.stop = stop;
          return {
            update: (done) => {
              this.progressed.push(`${done} of ${total}`);
              this.onProgress(done);
            },
            hide: () => void this.progressed.push("hidden"),
          };
        },
      },
      wait: () => {
        this.waits++;
        this.onWait();
        return Promise.resolve();
      },
      timeZone: () => this.timeZone,
      logError: (step, name) => void this.logged.push(`${step} ${name}`),
    };
    this.importer = new Importer(this.env);
  }

  get state(): State {
    return parseState(this.storage === null ? null : JSON.parse(this.storage));
  }

  /** Runs an import and returns the notice it ends with. */
  async import(): Promise<string> {
    this.shown = [];
    this.details = [];
    this.progressed = [];
    await this.importer.start();
    return this.shown.join("\n---\n");
  }
}
