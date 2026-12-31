import type { ChildProcessWithoutNullStreams, SpawnOptionsWithoutStdio } from "node:child_process";
import { MeetingError, SourceError, type Meeting, type MeetingHeader, type MeetingSource, type SourceProblem } from "../core/ports.ts";

export interface Launch {
  command: string;
  args: string[];
  options: SpawnOptionsWithoutStdio;
}

/** Runs `action` after a delay, and returns the function that cancels it. */
export type Delay = (action: () => void, milliseconds: number) => () => void;

export interface Limits {
  start: number;
  request: number;
  end: number;
  lineBytes: number;
}

type Fields = Record<string, unknown>;

const DEFAULT_LIMITS: Limits = { start: 10_000, request: 30_000, end: 2_000, lineBytes: 256 * 1024 * 1024 };
const PAGE = 200;
const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/;

/** The ways to start the server of the installed app, in order. It always opens the database of that app. */
export function serverLaunches(home: string): Launch[] {
  return ["/Applications", `${home}/Applications`].map((folder) => ({
    command: `${folder}/Soufflé.app/Contents/MacOS/souffle-mcp`,
    args: [],
    options: { cwd: "/", env: { HOME: home }, shell: false },
  }));
}

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Milliseconds since the epoch, or null. A date without offset is in UTC. */
function parseDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = DATE.exec(value);
  if (!match) return null;
  const time = Date.parse(match[1] === undefined ? `${value}Z` : value);
  return Number.isNaN(time) ? null : time;
}

function optionalText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw new MeetingError();
  return value;
}

function optionalList(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new MeetingError();
  return value;
}

/** Soufflé uses the e-mail address of a calendar guest who has no name. */
function withoutAddresses(name: string): string {
  return name.split(/\s+/).filter((word) => !/[^@]@[^@]/.test(word)).join(" ");
}

function readMeeting(fields: Fields, id: string): Meeting {
  const startedAt = parseDate(fields.started_at);
  const { title, is_ongoing: ongoing } = fields;
  const structured = fields.structured_summary ?? {};
  const metadata = fields.metadata ?? {};
  if (fields.id !== id || typeof title !== "string" || typeof ongoing !== "boolean" || startedAt === null || !isFields(structured) || !isFields(metadata)) {
    throw new MeetingError();
  }
  return {
    id,
    title,
    startedAt,
    ongoing,
    participants: optionalList(metadata.participants).map((participant) => {
      if (!isFields(participant)) throw new MeetingError();
      return withoutAddresses(optionalText(participant.name));
    }),
    notes: optionalText(fields.notes),
    summary: optionalText(fields.summary),
    decisions: optionalList(structured.decisions).map(optionalText),
    actionItems: optionalList(structured.action_items).map((item) => {
      if (!isFields(item) || typeof item.text !== "string") throw new MeetingError();
      return { text: item.text, owner: optionalText(item.owner) || null };
    }),
    transcript: optionalText(fields.transcript),
  };
}

/** The server refused a request, in words meant for developers. */
class Refusal extends Error {
  override name = "Refusal";
}

/** Reads meetings through the MCP server bundled with Soufflé: one JSON object per line on a pipe. */
export class SouffleSource implements MeetingSource {
  readonly #launches: readonly (() => ChildProcessWithoutNullStreams)[];
  readonly #delay: Delay;
  readonly #signal: AbortSignal;
  readonly #limits: Limits;
  #child: ChildProcessWithoutNullStreams | null = null;
  #ended: Promise<void> = Promise.resolve();
  #ready = false;
  #failure: SourceError | null = null;
  #pending: { id: number; resolve: (result: unknown) => void; reject: (error: Error) => void } | null = null;
  #lastId = 0;
  #pieces: string[] = [];
  #pieceBytes = 0;
  #errors = "";

  /** The first program that exists is used. Aborting the signal ends the server at once. */
  constructor(launches: readonly (() => ChildProcessWithoutNullStreams)[], delay: Delay, signal: AbortSignal, limits: Partial<Limits> = {}) {
    this.#launches = launches;
    this.#delay = delay;
    this.#signal = signal;
    this.#limits = { ...DEFAULT_LIMITS, ...limits };
  }

  async list(): Promise<{ meetings: MeetingHeader[]; complete: boolean }> {
    await this.#start();
    const meetings = new Map<string, MeetingHeader>();
    let complete = true;
    let to: string | undefined;
    let toTime = Infinity;
    for (;;) {
      const page = await this.#listPage(to);
      const before = meetings.size;
      let last: { text: string; time: number } | null = null;
      for (const entry of page) {
        const { id, title, started_at: startedAt, is_ongoing: ongoing } = entry;
        if (ongoing === undefined) throw new SourceError("cannotShare");
        if (typeof id !== "string" || typeof title !== "string" || typeof ongoing !== "boolean") throw new SourceError("badAnswer");
        if (!meetings.has(id)) meetings.set(id, { id, title, ongoing });
        const time = parseDate(startedAt);
        if (time === null) continue;
        // A server that ignores `to` would make this loop endless.
        if (time > toTime) throw new SourceError("badAnswer");
        last = { text: startedAt as string, time };
      }
      if (page.length < PAGE || last === null) return { meetings: [...meetings.values()], complete };
      if (meetings.size > before) {
        to = last.text;
        // The date may have a fraction of a millisecond, which is lost in `time`.
        toTime = last.time + 1;
      } else {
        complete = false;
        toTime = Math.min(last.time, toTime - 1);
        to = new Date(toTime).toISOString();
      }
    }
  }

  async read(id: string): Promise<Meeting | null> {
    let fields: Fields;
    try {
      fields = await this.#callTool("get_meeting", { id, include: ["transcript", "summary", "notes", "metadata"] });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (error.message.startsWith("Meeting not found")) return null;
      throw new MeetingError();
    }
    return readMeeting(fields, id);
  }

  async close(): Promise<void> {
    const child = this.#child;
    if (!child) return;
    this.#fail("closed");
    child.stdin.end();
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (await this.#endsInTime()) return;
      child.kill(signal);
    }
    await this.#endsInTime();
  }

  async #listPage(to: string | undefined): Promise<Fields[]> {
    let fields: Fields;
    try {
      fields = await this.#callTool("list_meetings", to === undefined ? { limit: PAGE } : { limit: PAGE, to });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw new SourceError(error.message.includes("newer than version") ? "databaseTooNew" : "databaseUnreadable");
    }
    const { meetings } = fields;
    if (!Array.isArray(meetings) || !meetings.every(isFields)) throw new SourceError("badAnswer");
    return meetings;
  }

  async #open(): Promise<ChildProcessWithoutNullStreams> {
    for (const launch of this.#launches) {
      if (this.#signal.aborted) throw new SourceError("closed");
      let child: ChildProcessWithoutNullStreams;
      try {
        child = launch();
      } catch {
        throw new SourceError("cannotShare");
      }
      const error = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
        child.once("spawn", () => resolve(null));
        child.once("error", resolve);
      });
      if (error === null) return child;
      if (error.code !== "ENOENT") throw new SourceError("cannotShare");
    }
    throw new SourceError("notInstalled");
  }

  async #start(): Promise<void> {
    const child = await this.#open();
    this.#child = child;
    this.#ended = new Promise((resolve) => child.once("exit", () => resolve()));
    // A signal that cannot be sent.
    child.on("error", () => undefined);
    child.once("close", (code) => {
      const missing = !this.#ready && code === 1 && /database not found/i.test(this.#errors);
      this.#fail(missing ? "noDatabase" : "badAnswer");
    });
    // Writing to a server that has already ended gives EPIPE. The end itself is seen by "close".
    child.stdin.on("error", () => undefined);
    child.stdout.setEncoding("utf8").on("data", (piece: string) => this.#receive(piece));
    child.stderr.setEncoding("utf8").on("data", (piece: string) => {
      this.#errors = (this.#errors + piece).slice(-4096);
    });
    const abort = () => {
      this.#fail("closed");
      child.kill("SIGTERM");
    };
    this.#signal.addEventListener("abort", abort, { once: true });
    if (this.#signal.aborted) abort();
    void this.#ended.then(() => this.#signal.removeEventListener("abort", abort));

    try {
      const clientInfo = { name: "obsidian-souffle", version: "0.1.1" };
      const greeting = await this.#request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo }, this.#limits.start);
      if (!isFields(greeting) || typeof greeting.protocolVersion !== "string") throw new SourceError("badAnswer");
      this.#ready = true;
      this.#send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const answer = await this.#request("tools/list", {});
      if (!isFields(answer) || !Array.isArray(answer.tools)) throw new SourceError("badAnswer");
      const names = answer.tools.map((tool: unknown) => (isFields(tool) ? tool.name : undefined));
      if (!names.includes("list_meetings") || !names.includes("get_meeting")) throw new SourceError("cannotShare");
    } catch (error) {
      throw error instanceof Refusal ? new SourceError("badAnswer") : error;
    }
  }

  async #callTool(name: "list_meetings" | "get_meeting", args: Fields): Promise<Fields> {
    const result = await this.#request("tools/call", { name, arguments: args });
    if (!isFields(result)) throw new Refusal("no result");
    if (result.isError === true) {
      const first: unknown = Array.isArray(result.content) ? result.content[0] : undefined;
      throw new Refusal(isFields(first) && typeof first.text === "string" ? first.text : "no reason");
    }
    if (!isFields(result.structuredContent)) throw new Refusal("no content");
    return result.structuredContent;
  }

  async #request(method: string, params: Fields, limit = this.#limits.request): Promise<unknown> {
    if (this.#failure) throw this.#failure;
    const id = ++this.#lastId;
    const cancel = this.#delay(() => this.#fail("noAnswer"), limit);
    try {
      return await new Promise((resolve, reject) => {
        this.#pending = { id, resolve, reject };
        this.#send({ jsonrpc: "2.0", id, method, params });
      });
    } finally {
      this.#pending = null;
      cancel();
    }
  }

  #send(message: Fields): void {
    this.#child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #receive(piece: string): void {
    if (this.#failure) return;
    let start = 0;
    for (let end = piece.indexOf("\n"); end !== -1; end = piece.indexOf("\n", start)) {
      this.#pieces.push(piece.slice(start, end));
      const line = this.#pieces.join("");
      this.#pieces = [];
      this.#pieceBytes = 0;
      start = end + 1;
      this.#receiveLine(line);
    }
    const rest = piece.slice(start);
    if (rest === "") return;
    this.#pieces.push(rest);
    this.#pieceBytes += Buffer.byteLength(rest, "utf8");
    if (this.#pieceBytes > this.#limits.lineBytes) {
      this.#pieces = [];
      this.#fail("badAnswer");
    }
  }

  #receiveLine(line: string): void {
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.#fail("badAnswer");
      return;
    }
    if (!isFields(message)) {
      this.#fail("badAnswer");
      return;
    }
    const pending = this.#pending;
    if (message.method !== undefined || !pending || message.id !== pending.id) return;
    if (isFields(message.error)) {
      pending.reject(new Refusal(typeof message.error.message === "string" ? message.error.message : "no reason"));
    } else if (message.result !== undefined) {
      pending.resolve(message.result);
    } else {
      this.#fail("badAnswer");
    }
  }

  /** The first failure is the one that explains the others. */
  #fail(problem: SourceProblem): void {
    this.#failure ??= new SourceError(problem);
    this.#pending?.reject(this.#failure);
  }

  #endsInTime(): Promise<boolean> {
    return new Promise((resolve) => {
      const cancel = this.#delay(() => resolve(false), this.#limits.end);
      void this.#ended.then(() => {
        cancel();
        resolve(true);
      });
    });
  }
}
