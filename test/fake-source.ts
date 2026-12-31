import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SouffleSource, type Delay, type Limits } from "../src/source/souffle.ts";
import type { Script } from "./fake-server.ts";

const SERVER = fileURLToPath(new URL("./fake-server.ts", import.meta.url));

export const delay: Delay = (action, milliseconds) => {
  const timer = setTimeout(action, milliseconds);
  return () => clearTimeout(timer);
};

export interface LogEntry {
  pid?: number;
  env?: string[];
  cwd?: string;
  signal?: string;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

export interface FakeSource {
  source: SouffleSource;
  child: () => ChildProcessWithoutNullStreams;
  controller: AbortController;
  log: () => LogEntry[];
}

/** Gives `use` a client connected to a fake server, and removes everything afterwards. */
export async function withFakeSource(script: Script, use: (fake: FakeSource) => Promise<void>, limits: Partial<Limits> = {}): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "meeting-filer-fake-"));
  const scriptPath = join(folder, "script.json");
  const logPath = join(folder, "log.jsonl");
  writeFileSync(scriptPath, JSON.stringify(script));
  writeFileSync(logPath, "");
  const controller = new AbortController();
  let child: ChildProcessWithoutNullStreams | null = null;
  const launch = () => {
    child = spawn(process.execPath, [SERVER, scriptPath, logPath], { cwd: "/", env: { HOME: folder } });
    return child;
  };
  const started = () => {
    if (!child) throw new Error("the fake server was not started");
    return child;
  };
  try {
    await use({
      source: new SouffleSource(launch, delay, controller.signal, limits),
      child: started,
      controller,
      log: () => readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogEntry),
    });
  } finally {
    (child as ChildProcessWithoutNullStreams | null)?.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A meeting in the shape of the server's answers. */
export function rawMeeting(id: string, startedAt: string, change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: `Meeting ${id}`,
    started_at: startedAt,
    ended_at: startedAt,
    is_ongoing: false,
    transcript: "Me: Hello",
    summary: null,
    structured_summary: null,
    ...change,
  };
}
